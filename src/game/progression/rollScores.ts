/**
 * Rolls a 4d6-drop-lowest ability array at run start and assigns it in class-priority order.
 * Seeded through a per-PC sub-seed derived from the run seed, so a reroll is reproducible and
 * independent of how much dungeon-gen RNG has been consumed. Rolls directly off the sub-seed
 * (never the global dice RNG) so it can't disturb a run's main roll stream.
 *
 * @module game/progression/rollScores
 */

import { Seed } from '../rng/seed';
import { abilityKeyFromName } from '../../engine/srd2024parse';
import type { Ability, AbilityScores } from '../../engine/character';
import type { Open5eClass } from '../../engine/srdTypes';

const ORDER: Ability[] = ['str', 'dex', 'con', 'int', 'wis', 'cha'];

/**
 * Editorial per-class ability priority: the six rolled values, sorted high->low, drop into this
 * order. Hand-tuned to match how each class actually wants its stats (the same intent the old
 * roguelike encoded in its fixed per-class arrays). A class not listed falls back to a priority
 * derived from its `saving_throws`.
 */
const CLASS_PRIORITY: Record<string, Ability[]> = {
  Barbarian: ['str', 'con', 'dex', 'wis', 'cha', 'int'],
  Bard: ['cha', 'dex', 'con', 'wis', 'int', 'str'],
  Cleric: ['wis', 'con', 'str', 'cha', 'dex', 'int'],
  Druid: ['wis', 'con', 'dex', 'int', 'cha', 'str'],
  Fighter: ['str', 'con', 'dex', 'wis', 'int', 'cha'],
  Monk: ['dex', 'wis', 'con', 'str', 'int', 'cha'],
  Paladin: ['str', 'cha', 'con', 'wis', 'dex', 'int'],
  Ranger: ['dex', 'wis', 'con', 'str', 'int', 'cha'],
  Rogue: ['dex', 'con', 'int', 'wis', 'cha', 'str'],
  Sorcerer: ['cha', 'con', 'dex', 'wis', 'int', 'str'],
  Warlock: ['cha', 'con', 'dex', 'wis', 'int', 'str'],
  Wizard: ['int', 'con', 'dex', 'wis', 'cha', 'str'],
};

/** Fills out a partial priority list with the remaining abilities in canonical order. */
function completePriority(head: Ability[]): Ability[] {
  return [...head, ...ORDER.filter((a) => !head.includes(a))];
}

/** The priority order for a class record (table first, then a saves-derived fallback). */
export function priorityForClass(
  classData: Pick<Open5eClass, 'name' | 'saving_throws'>,
): Ability[] {
  const table = CLASS_PRIORITY[classData.name];
  if (table) return table;
  const saves = classData.saving_throws.map((s) => abilityKeyFromName(s.name));
  if (saves.length === 0) {
    // No hand-tuned row and nothing to derive an order from -- assigning by a blind default
    // would silently dump the best roll into CON for every such class. Fail loudly instead.
    throw new Error(
      `priorityForClass: "${classData.name}" is not in CLASS_PRIORITY and has no ` +
        `saving_throws to derive a priority order from.`,
    );
  }
  return completePriority([...saves, 'con', 'dex']);
}

/** One 4d6-drop-lowest total off `seed`. */
function roll4d6DropLowestFrom(seed: Seed): number {
  const dice = [seed.nextInt(1, 6), seed.nextInt(1, 6), seed.nextInt(1, 6), seed.nextInt(1, 6)];
  dice.sort((a, b) => a - b);
  return dice[1] + dice[2] + dice[3];
}

export interface RolledAbilityScores {
  /** The six 4d6-drop-lowest totals, in the order they were rolled. */
  rolls: number[];
  /** The rolls sorted high->low. */
  sorted: number[];
  /** The final assignment: sorted values dropped into the class's priority order. */
  scores: AbilityScores;
  /** The priority order used for the assignment. */
  priority: Ability[];
}

/**
 * Rolls six 4d6-drop-lowest totals against a sub-seed derived from `runSeed`, `pcIndex`, and
 * `rerollCount`, then assigns them in the class's priority order. Deterministic: the same
 * (runSeed, pcIndex, rerollCount) always yields the same result.
 */
export function rollAndAssignAbilityScores(
  runSeed: string,
  pcIndex: number,
  rerollCount: number,
  classData: Pick<Open5eClass, 'name' | 'saving_throws'>,
): RolledAbilityScores {
  const sub = new Seed(`${runSeed}:pc${pcIndex}:${rerollCount}`);
  const rolls = Array.from({ length: 6 }, () => roll4d6DropLowestFrom(sub));

  const sorted = [...rolls].sort((a, b) => b - a);
  const priority = priorityForClass(classData);
  const scores = {} as AbilityScores;
  priority.forEach((ability, i) => {
    scores[ability] = sorted[i];
  });

  return { rolls, sorted, scores, priority };
}
