/**
 * The non-combat resolution engine — the counterpart to the grid-combat resolver. Rooms
 * (events now; god / forge / puzzle later) call these to turn a party's ability spread into a
 * pass/fail against a difficulty tier, reusing `Character.rollAbilityCheck` so every rule it
 * already models (conditions, exhaustion, Halfling Luck, Heroic Inspiration, trait save
 * advantage) still applies.
 *
 * Determinism: every roll goes through the shared engine dice source (`src/engine/dice.ts`),
 * exactly like combat — non-deterministic in normal play, seeded only when a test opts in via
 * `tests/helpers/seededDice.ts`. Consecutive checks are therefore statistically independent (no
 * per-check generator drawing a first value off near-identical seed strings).
 *
 * @module game/rooms/skillCheck
 */

import { type D20RollResult } from '../../engine/dice';
import { activeConditionEffects, type Ability, type Character } from '../../engine/character';
import { SKILL_NAMES } from '../../engine/srd2024parse';
import type { Party } from '../party/Party';

export type Tier = 'trivial' | 'easy' | 'medium' | 'hard' | 'brutal';

/** How well the chosen PC / ability fits the obstacle: a perfect fit rolls with advantage, a
 * nonsensical one with disadvantage. */
export type Thematic = 'perfect' | 'nonsense';

export interface CheckSpec {
  ability?: Ability;
  /** A canonical `SKILL_NAMES` entry; its ability is looked up, and proficiency counts. */
  skill?: string;
  tier: Tier;
  thematic?: Thematic;
  /** Added to the tier DC (e.g. a Blessing that eases god trials). Clamped so the DC never drops below 5. */
  dcDelta?: number;
  /** Ability-check tags for this obstacle; an acting PC's equipped skill-check gear whose
   * `checkTags` intersect these adds its `checkTagBonus` / `checkTagAdvantage` to the roll. */
  tags?: string[];
}

export interface CheckResultView {
  who: string;
  ability: Ability;
  skill?: string;
  proficient: boolean;
  dc: number;
  roll: D20RollResult;
  success: boolean;
}

export interface PartyCheckResult {
  dc: number;
  passes: number;
  fails: number;
  perMember: CheckResultView[];
  /** `passes >= ceil(living / 2)`. */
  success: boolean;
}

export interface Obstacle {
  ability?: Ability;
  skill?: string;
  tier: Tier;
  thematic?: Thematic;
  dcDelta?: number;
  /** See `CheckSpec.tags`. */
  tags?: string[];
  /** Puzzle only: a held `consumable: 'bypass'` item whose `bypassTags` intersect these can
   * auto-clear this obstacle (see GameStateManager.puzzleBypass). */
  bypassTags?: string[];
}

export interface ChallengeResult {
  successes: number;
  failures: number;
  successesNeeded: number;
  failuresAllowed: number;
  outcome: 'full' | 'partial' | 'zero';
  steps: CheckResultView[];
}

/** Canonical 5e skill -> the ability its check uses. Keys are exactly `SKILL_NAMES`. */
export const SKILL_ABILITY: Record<string, Ability> = {
  Athletics: 'str',
  Acrobatics: 'dex',
  'Sleight of Hand': 'dex',
  Stealth: 'dex',
  Arcana: 'int',
  History: 'int',
  Investigation: 'int',
  Nature: 'int',
  Religion: 'int',
  'Animal Handling': 'wis',
  Insight: 'wis',
  Medicine: 'wis',
  Perception: 'wis',
  Survival: 'wis',
  Deception: 'cha',
  Intimidation: 'cha',
  Performance: 'cha',
  Persuasion: 'cha',
};

/** DC ladder keyed to the shared party level `L` (see docs/core-gameplay-design.md §3.2). */
export function dcFor(tier: Tier, partyLevel: number): number {
  const L = Math.max(1, partyLevel);
  switch (tier) {
    case 'trivial':
      return 8 + Math.floor(L / 4);
    case 'easy':
      return 10 + Math.floor(L / 3);
    case 'medium':
      return 12 + Math.floor(L / 2);
    case 'hard':
      return 15 + Math.floor(L / 2);
    case 'brutal':
      return 18 + Math.floor(L / 2);
  }
}

function abilityOf(spec: CheckSpec | Obstacle): Ability {
  if (spec.ability) return spec.ability;
  if (spec.skill && SKILL_ABILITY[spec.skill]) return SKILL_ABILITY[spec.skill];
  return 'wis';
}

/** Living, conscious PCs — a downed member throws inside `rollAbilityCheck` on an action check. */
function living(party: Party): Character[] {
  return party.members.filter((m) => m.hp > 0 && !m.isDead());
}

function isProficient(m: Character, skill?: string): boolean {
  return !!skill && (m.proficiencies?.includes(skill) ?? false);
}

/** Approximate score for *picking* which PC attempts a check (the roll adds equipment/trait
 * bonuses on top). */
function selectionScore(m: Character, ability: Ability, prof: boolean): number {
  return m.abilityModifier(ability) + (prof ? m.proficiencyBonus : 0);
}

function advDis(thematic?: Thematic): { advantage?: boolean; disadvantage?: boolean } {
  if (thematic === 'perfect') return { advantage: true };
  if (thematic === 'nonsense') return { disadvantage: true };
  return {};
}

/**
 * Skill-check gear the acting PC is carrying that matches this obstacle's `tags`: the summed
 * flat `checkTagBonus` and whether any matching item grants advantage. Only equipped items count.
 */
export function taggedGearFor(
  pc: Character,
  tags: string[] | undefined,
): { bonus: number; advantage: boolean } {
  if (!tags || tags.length === 0) return { bonus: 0, advantage: false };
  const want = new Set(tags);
  let bonus = 0;
  let advantage = false;
  for (const it of pc.inventory) {
    if (!it.equipped || !it.checkTags?.some((t) => want.has(t))) continue;
    bonus += it.checkTagBonus ?? 0;
    if (it.checkTagAdvantage) advantage = true;
  }
  return { bonus, advantage };
}

/** The `rollAbilityCheck` options for `pc` attempting `spec`: proficiency, the thematic
 * advantage/disadvantage, and any tag-matched skill-check gear folded in. */
function rollOptsFor(
  pc: Character,
  spec: CheckSpec,
  proficient: boolean,
): { proficient: boolean; advantage?: boolean; disadvantage?: boolean; bonus?: number } {
  const ad = advDis(spec.thematic);
  const gear = taggedGearFor(pc, spec.tags);
  return {
    proficient,
    advantage: ad.advantage || gear.advantage || undefined,
    disadvantage: ad.disadvantage || undefined,
    bonus: gear.bonus || undefined,
  };
}

function toView(
  m: Character | null,
  ability: Ability,
  skill: string | undefined,
  proficient: boolean,
  dc: number,
  roll: D20RollResult | null,
): CheckResultView {
  return {
    who: m?.name ?? '—',
    ability,
    skill,
    proficient,
    dc,
    roll:
      roll ?? {
        rolls: [0],
        chosen: 0,
        modifier: 0,
        total: 0,
        mode: 'normal',
        isCriticalHit: false,
        isCriticalMiss: false,
      },
    success: roll ? roll.total >= dc : false,
  };
}

/** One PC — the best-fit living member — rolls against the tier DC. */
export function resolveSoloCheck(
  party: Party,
  spec: CheckSpec,
  partyLevel: number,
): CheckResultView {
  const ability = abilityOf(spec);
  const dc = Math.max(5, dcFor(spec.tier, partyLevel) + (spec.dcDelta ?? 0));
  const pool = living(party);
  if (pool.length === 0) return toView(null, ability, spec.skill, false, dc, null);

  const pc = [...pool].sort((a, b) => {
    const sa = selectionScore(a, ability, isProficient(a, spec.skill));
    const sb = selectionScore(b, ability, isProficient(b, spec.skill));
    return sb - sa;
  })[0];

  const prof = isProficient(pc, spec.skill);
  const result = pc.rollAbilityCheck(ability, dc, rollOptsFor(pc, spec, prof));
  return toView(pc, ability, spec.skill, prof, dc, result.roll);
}

/**
 * Resolve one check for a *named* PC (the player picked them for this obstacle) rather than the
 * best-fit member. An absent, downed, or dead PC yields a synthetic auto-fail view — no roll,
 * `success: false` — because `rollAbilityCheck` throws for an incapacitated actor on an action
 * check. The caller computes `spec.thematic` for the assignment before calling.
 */
export function resolveAssignedCheck(
  party: Party,
  spec: CheckSpec,
  pcName: string,
  partyLevel: number,
): CheckResultView {
  const ability = abilityOf(spec);
  const dc = Math.max(5, dcFor(spec.tier, partyLevel) + (spec.dcDelta ?? 0));
  const pc = party.members.find((m) => m.name === pcName) ?? null;
  if (!pc || pc.hp <= 0 || pc.isDead()) return toView(pc, ability, spec.skill, false, dc, null);
  const prof = isProficient(pc, spec.skill);
  const result = pc.rollAbilityCheck(ability, dc, rollOptsFor(pc, spec, prof));
  return toView(pc, ability, spec.skill, prof, dc, result.roll);
}

/** Percent chance of `resolveAssignedCheck`, where a natural 20 always passes and a 1 never does.
 * shortcut: leaves out rerolls (Halfling Luck, Inspiration), so those heroes do a little better. */
export function checkOdds(pc: Character, spec: CheckSpec, partyLevel: number): number {
  const dc = Math.max(5, dcFor(spec.tier, partyLevel) + (spec.dcDelta ?? 0));
  const opts = rollOptsFor(pc, spec, isProficient(pc, spec.skill));
  const mod =
    displayCheckModifier(pc, abilityOf(spec), spec.skill) +
    (opts.bonus ?? 0) +
    pc.equipmentAbilityCheckBonus() -
    2 * pc.exhaustionLevel();
  const once = Math.max(1, Math.min(19, 21 - (dc - mod))) / 20;
  const worse =
    !!opts.disadvantage ||
    activeConditionEffects(pc.conditions).some((e) => e.disadvantageOnAbilityChecks);
  const p =
    !!opts.advantage === worse ? once : worse ? once * once : 1 - (1 - once) * (1 - once);
  return Math.round(p * 100);
}

/** Approximate ability-check modifier for display (the roll adds gear/trait bonuses on top). */
export function displayCheckModifier(m: Character, ability: Ability, skill?: string): number {
  return m.abilityModifier(ability) + (isProficient(m, skill) ? m.proficiencyBonus : 0);
}

/**
 * The living PC `resolveSoloCheck` would send at `obstacle` — the best-fit member by
 * `selectionScore`, ties broken by party order. Exposed so a stepped challenge (god trial) can
 * auto-resolve with the same picks `resolveSkillChallenge` would make. Null when no PC is up.
 */
export function bestFitPcName(party: Party, obstacle: Obstacle): string | null {
  const ability = abilityOf(obstacle);
  const pool = living(party);
  if (pool.length === 0) return null;
  return [...pool].sort(
    (a, b) =>
      selectionScore(b, ability, isProficient(b, obstacle.skill)) -
      selectionScore(a, ability, isProficient(a, obstacle.skill)),
  )[0].name;
}

/** Public form of the in-file `isProficient` helper — for a room's candidate list. */
export function isSkillProficient(m: Character, skill?: string): boolean {
  return isProficient(m, skill);
}

/** Every living PC rolls; the party passes with at least half succeeding. */
export function resolvePartyCheck(
  party: Party,
  spec: CheckSpec,
  partyLevel: number,
): PartyCheckResult {
  const ability = abilityOf(spec);
  const dc = dcFor(spec.tier, partyLevel);
  const pool = living(party);
  const need = Math.ceil(pool.length / 2);

  const perMember = pool.map((m) => {
    const prof = isProficient(m, spec.skill);
    const result = m.rollAbilityCheck(ability, dc, rollOptsFor(m, spec, prof));
    return toView(m, ability, spec.skill, prof, dc, result.roll);
  });

  const passes = perMember.filter((v) => v.success).length;
  return { dc, passes, fails: perMember.length - passes, perMember, success: passes >= need };
}

/**
 * X successes before Y failures. Each obstacle is attempted by the best-fit living PC. Minimal
 * for now — event rooms mostly use solo/party checks; the interactive assignment UI comes with
 * puzzle / god rooms.
 */
export function resolveSkillChallenge(
  party: Party,
  opts: {
    obstacles: Obstacle[];
    successesNeeded: number;
    failuresAllowed: number;
    partyLevel: number;
  },
): ChallengeResult {
  const { obstacles, successesNeeded, failuresAllowed, partyLevel } = opts;
  let successes = 0;
  let failures = 0;
  const steps: CheckResultView[] = [];

  for (let j = 0; j < obstacles.length; j++) {
    if (successes >= successesNeeded || failures > failuresAllowed) break;
    const ob = obstacles[j];
    const step = resolveSoloCheck(
      party,
      {
        ability: ob.ability,
        skill: ob.skill,
        tier: ob.tier,
        thematic: ob.thematic,
        dcDelta: ob.dcDelta,
        tags: ob.tags,
      },
      partyLevel,
    );
    steps.push(step);
    if (step.success) successes++;
    else failures++;
  }

  const outcome: ChallengeResult['outcome'] =
    successes >= successesNeeded ? 'full' : successes > 0 ? 'partial' : 'zero';
  return { successes, failures, successesNeeded, failuresAllowed, outcome, steps };
}

/** Guard used by a test: the skill->ability map covers exactly the canonical skill list. */
export const SKILL_ABILITY_KEYS = Object.keys(SKILL_ABILITY);
export { SKILL_NAMES };
