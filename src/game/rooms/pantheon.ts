/**
 * The pantheon behind God Rooms (docs/core-gameplay-design.md §5). Each god is an SRD-safe
 * archetype with a themed skill-challenge trial and a pool of Blessings (see `blessings.ts`).
 * The trial is resolved one obstacle at a time — the player assigns a PC to each — with a
 * retained auto path (`resolveSkillChallenge`) for a wholly-downed party; the outcome decides
 * what the room offers.
 *
 * @module game/rooms/pantheon
 */

import { Seed } from '../rng/seed';
import { weightedPick } from '../../utils/weightedPick';
import type { Ability, Character } from '../../engine/character';
import type { Act } from './events';
import { SKILL_ABILITY, type ChallengeResult, type Obstacle, type Thematic } from './skillCheck';

export type GodId =
  | 'warlord'
  | 'veiled-lady'
  | 'dawnfather'
  | 'deep-mother'
  | 'stormcaller'
  | 'keeper-of-doors';

export interface God {
  id: GodId;
  name: string;
  domain: string;
  /** Flavour shown on entry. */
  blurb: string;
  /** The trial — 5 authored obstacles, resolved as 3-successes-before-3-failures. */
  obstacles: Obstacle[];
  /** Blessing ids this god can offer (defined in `blessings.ts`). */
  pool: string[];
}

const STANDARD_SUCCESSES = 3;
const STANDARD_FAILURES = 3;

export const PANTHEON: God[] = [
  {
    id: 'warlord',
    name: 'The Warlord',
    domain: 'war, martial prowess',
    blurb: 'A scarred giant of a figure rests a greatsword point-down and watches you approach.',
    obstacles: [
      { skill: 'Athletics', ability: 'str', tier: 'hard', thematic: 'perfect' },
      { ability: 'con', tier: 'medium' },
      { skill: 'Intimidation', ability: 'cha', tier: 'medium' },
      { skill: 'Acrobatics', ability: 'dex', tier: 'medium' },
      { skill: 'Athletics', ability: 'str', tier: 'medium' },
    ],
    pool: ['warlord-edge', 'warlord-guard', 'warlord-onslaught'],
  },
  {
    id: 'veiled-lady',
    name: 'The Veiled Lady',
    domain: 'luck, fate, trickery',
    blurb: 'A masked woman shuffles a deck that never seems to hold the same cards twice.',
    obstacles: [
      { skill: 'Deception', ability: 'cha', tier: 'medium' },
      { skill: 'Sleight of Hand', ability: 'dex', tier: 'hard' },
      { skill: 'Insight', ability: 'wis', tier: 'medium' },
      { skill: 'Stealth', ability: 'dex', tier: 'medium' },
      { skill: 'Investigation', ability: 'int', tier: 'medium' },
    ],
    pool: ['veiled-fortune', 'veiled-hoard', 'veiled-purse'],
  },
  {
    id: 'dawnfather',
    name: 'The Dawnfather',
    domain: 'light, healing, protection',
    blurb: 'Warmth pours from a robed shape haloed in slow gold light.',
    obstacles: [
      { skill: 'Medicine', ability: 'wis', tier: 'medium' },
      { skill: 'Religion', ability: 'int', tier: 'medium' },
      { skill: 'Persuasion', ability: 'cha', tier: 'medium' },
      { ability: 'con', tier: 'hard', thematic: 'perfect' },
      { skill: 'Insight', ability: 'wis', tier: 'medium' },
    ],
    pool: ['dawn-succor', 'dawn-ward', 'dawn-resolve'],
  },
  {
    id: 'deep-mother',
    name: 'The Deep Mother',
    domain: 'nature, poison, endurance',
    blurb: 'Roots and pale fungus knot into the shape of a vast, patient face.',
    obstacles: [
      { ability: 'con', tier: 'hard', thematic: 'perfect' },
      { skill: 'Nature', ability: 'int', tier: 'medium' },
      { skill: 'Survival', ability: 'wis', tier: 'medium' },
      { skill: 'Athletics', ability: 'str', tier: 'medium' },
      { ability: 'con', tier: 'medium' },
    ],
    pool: ['deep-vigor', 'deep-hide', 'deep-rest'],
  },
  {
    id: 'stormcaller',
    name: 'The Stormcaller',
    domain: 'storm, motion, wrath',
    blurb: 'The air tastes of ozone. A shape of wind and lightning turns to face you.',
    obstacles: [
      { skill: 'Acrobatics', ability: 'dex', tier: 'hard' },
      { skill: 'Athletics', ability: 'str', tier: 'medium' },
      { ability: 'con', tier: 'medium' },
      { ability: 'dex', tier: 'medium' },
      { skill: 'Perception', ability: 'wis', tier: 'medium' },
    ],
    pool: ['storm-haste', 'storm-surge', 'storm-reflex'],
  },
  {
    id: 'keeper-of-doors',
    name: 'The Keeper of Doors',
    domain: 'secrets, arcana, the dungeon itself',
    blurb: 'A figure of hinges and keyholes regards you from a doorway that leads nowhere.',
    obstacles: [
      { skill: 'Arcana', ability: 'int', tier: 'hard', thematic: 'perfect' },
      { skill: 'Investigation', ability: 'int', tier: 'medium' },
      { skill: 'History', ability: 'int', tier: 'medium' },
      { skill: 'Perception', ability: 'wis', tier: 'medium' },
      { skill: 'Sleight of Hand', ability: 'dex', tier: 'medium' },
    ],
    pool: ['keeper-threshold', 'keeper-lore', 'keeper-wards'],
  },
];

export function godById(id: GodId): God {
  const g = PANTHEON.find((x) => x.id === id);
  if (!g) throw new Error(`unknown god: ${id}`);
  return g;
}

/** Seeded god pick for a room. `act` is accepted for future per-act weighting; weights are
 * uniform today. */
export function pickGod(seed: string, _act: Act): God {
  return weightedPick(
    PANTHEON.map((g) => [g, 1] as [God, number]),
    { nextFloat: () => new Seed(seed).nextFloat() },
  );
}

/** Build the `resolveSkillChallenge` input for a god's trial, stamping `dcDelta` onto every
 * obstacle (a Blessing can ease future trials). */
export function buildGodTrial(
  god: God,
  partyLevel: number,
  dcDelta: number,
): {
  obstacles: Obstacle[];
  successesNeeded: number;
  failuresAllowed: number;
  partyLevel: number;
} {
  return {
    obstacles: god.obstacles.map((o) => ({ ...o, dcDelta })),
    successesNeeded: STANDARD_SUCCESSES,
    failuresAllowed: STANDARD_FAILURES,
    partyLevel,
  };
}

/** A god is "angered" only when the party botches the trial badly — no successes and at least
 * two natural-1s. Costs a minor curse (see GameStateManager). */
export function angeredBy(result: ChallengeResult): boolean {
  return (
    result.outcome === 'zero' &&
    result.steps.filter((s) => s.roll.isCriticalMiss).length >= 2
  );
}

/**
 * Per-god "who belongs here" hints, used by {@link godThematic} to rate a player's assignment.
 * A domain-class PC leaning on the god's ability (or a proficient themed skill) rolls with
 * advantage; a poor-fit class that is also weak at the obstacle's ability rolls with
 * disadvantage. Anything in between falls through to the obstacle's authored `thematic`.
 */
const GOD_DOMAIN_FIT: Record<GodId, { classes: string[]; abilities: Ability[] }> = {
  warlord: { classes: ['Fighter', 'Barbarian', 'Paladin'], abilities: ['str'] },
  'veiled-lady': { classes: ['Rogue', 'Bard'], abilities: ['dex', 'cha'] },
  dawnfather: { classes: ['Cleric', 'Paladin'], abilities: ['wis'] },
  'deep-mother': { classes: ['Druid', 'Ranger', 'Barbarian'], abilities: ['con'] },
  stormcaller: { classes: ['Monk', 'Barbarian', 'Ranger'], abilities: ['dex'] },
  'keeper-of-doors': { classes: ['Wizard', 'Rogue'], abilities: ['int'] },
};

function abilityOfObstacle(ob: Obstacle): Ability {
  return ob.ability ?? (ob.skill ? SKILL_ABILITY[ob.skill] : undefined) ?? 'wis';
}

/**
 * How well `pc` fits `obstacle` in `godId`'s trial. Mirrors `puzzleThematic`: `'perfect'` when
 * the PC's class matches the god's domain and they are strong at the obstacle (its ability is
 * one the god favours, or they are proficient in its skill); `'nonsense'` for a clearly wrong
 * pick (off-domain class, a negative modifier at the obstacle's ability, no proficiency);
 * otherwise `undefined` so the caller keeps the obstacle's authored fit.
 */
export function godThematic(
  godId: GodId,
  pc: Character,
  obstacle: Obstacle,
): Thematic | undefined {
  const ability = abilityOfObstacle(obstacle);
  const fit = GOD_DOMAIN_FIT[godId];
  const classMatch = !!pc.characterClass && fit.classes.includes(pc.characterClass);
  const abilityMatch = fit.abilities.includes(ability);
  const skillProf = !!obstacle.skill && (pc.proficiencies?.includes(obstacle.skill) ?? false);

  if (classMatch && (abilityMatch || skillProf)) return 'perfect';
  if (!classMatch && !skillProf && pc.abilityModifier(ability) < 0) return 'nonsense';
  return undefined;
}

/** One resolved obstacle, log-friendly. */
export interface GodStepView {
  who: string;
  skill?: string;
  ability: string;
  dc: number;
  total: number;
  success: boolean;
}

/**
 * Serializable projection for the UI. `stage: 'trial'` is the in-progress assignment loop;
 * `stage: 'choice'` is the finished trial's blessing / Favor / petition offer.
 */
export type GodView =
  | {
      stage: 'trial';
      id: GodId;
      name: string;
      domain: string;
      blurb: string;
      /** The obstacle awaiting an assignment, or absent once every obstacle is spent. */
      current?: { skill?: string; ability: string; dc: number; index: number };
      tally: {
        successes: number;
        successesNeeded: number;
        failures: number;
        failuresAllowed: number;
      };
      steps: GodStepView[];
      candidates: Array<{ name: string; modifier: number; proficient: boolean; downed: boolean }>;
    }
  | {
      stage: 'choice';
      id: GodId;
      name: string;
      domain: string;
      blurb: string;
      outcome: ChallengeResult['outcome'];
      angered: boolean;
      atCap: boolean;
      steps: GodStepView[];
      /** Offered Blessings (empty when at the cap). */
      offer: Array<{ id: string; name: string; rarity: 'lesser' | 'greater'; desc: string }>;
      favorOffer: number;
      canPetition: boolean;
    };
