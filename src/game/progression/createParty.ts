/**
 * Headless party creation: turn a set of per-PC choices + rolled ability scores into a Party of
 * four Characters, built through the SRD character builder. The React creation wizard collects
 * the choices; this is the pure assembly step it and the tests both call.
 *
 * @module game/progression/createParty
 */

import { buildCharacterFromSRD } from '../../engine/characterBuilder';
import { Character } from '../../engine/character';
import type { SrdFinders } from '../../engine/srdTypes';
import type { Ability, AbilityScores, CharacterOptions } from '../../engine/character';
import { Party } from '../party/Party';
import { hydrateSpellcasting } from './hydrateSpellcasting';
import { applyClassFeatures } from './classFeatures';
import { applySpeciesTraits } from './speciesTraits';
import { applyOriginFeat, applyVersatileFeat } from './originFeats';

export interface PartyMemberChoice {
  name: string;
  species: string;
  class: string;
  background: string;
  /** Class-list skill picks -- exact count enforced by the builder. */
  skillProficiencies: string[];
  /** The background's +3 ability split (one +2/one +1, or three +1s). */
  abilityScoreIncrease: Partial<Record<Ability, number>>;
  armor?: string;
  shield?: boolean;
  toolProficiencies?: string[];
  classEquipmentChoice: string;
  backgroundEquipmentChoice: string;
  /** Elven Lineage / Fiendish Legacy row name (e.g. "Wood Elf", "Infernal"). */
  speciesLineage?: string;
  /** Spellcasting ability chosen for a lineage's granted spells. */
  lineageSpellAbility?: Ability;
  /** Embedded species skill pick (Elf Keen Senses, Human Skillful). */
  speciesSkillChoice?: string;
  /** Extra skill picks from an origin feat that grants them (Skilled: 3). */
  originSkillChoices?: string[];
  /** Human's Versatile trait: a second Origin feat of choice. */
  versatileFeat?: string;
}

/** Builds one Character's CharacterOptions from a choice + its rolled base ability scores. */
export async function createPartyMember(
  choice: PartyMemberChoice,
  rolledScores: AbilityScores,
  srd: SrdFinders,
): Promise<CharacterOptions> {
  const options = await buildCharacterFromSRD(
    {
      name: choice.name,
      species: choice.species,
      class: choice.class,
      background: choice.background,
      abilityScores: rolledScores,
      abilityScoreIncrease: choice.abilityScoreIncrease,
      armor: choice.armor,
      shield: choice.shield,
      skillProficiencies: choice.skillProficiencies,
      toolProficiencies: choice.toolProficiencies,
      classEquipmentChoice: choice.classEquipmentChoice,
      backgroundEquipmentChoice: choice.backgroundEquipmentChoice,
    },
    srd,
  );
  return { ...options, isPlayerCharacter: true };
}

/** Builds a full Party from parallel arrays of choices and their rolled scores. */
export async function createParty(
  choices: PartyMemberChoice[],
  rolledScores: AbilityScores[],
  srd: SrdFinders,
  opts?: { gold?: number },
): Promise<Party> {
  if (choices.length !== rolledScores.length) {
    throw new Error('createParty: choices and rolledScores must be the same length.');
  }
  if (choices.length === 0) {
    throw new Error('createParty: needs at least one member.');
  }
  const names = choices.map((c) => c.name.trim());
  if (names.some((n) => !n)) {
    throw new Error('createParty: every member needs a non-empty name.');
  }
  if (new Set(names).size !== names.length) {
    throw new Error(`createParty: member names must be unique (got ${names.join(', ')}).`);
  }
  const memberOptions = await Promise.all(
    choices.map((choice, i) => createPartyMember(choice, rolledScores[i], srd)),
  );
  // Hydrate spellcasting on real Character instances, then hand the party their JSON.
  let startingGold = opts?.gold ?? 0;
  const hydrated = await Promise.all(
    memberOptions.map(async (options, i) => {
      const c = Character.fromJSON(options);
      await hydrateSpellcasting(c);
      applyClassFeatures(c);
      // Species traits + origin feat run after spellcasting so lineage cantrips / Magic Initiate
      // can extend an already-built loadout (and seed one for a non-caster).
      await applySpeciesTraits(c, choices[i], srd);
      await applyOriginFeat(c, choices[i], srd);
      await applyVersatileFeat(c, choices[i].versatileFeat);
      // Party-based play pools gold: fold each PC's starting coins into the shared purse and
      // zero their personal pouch.
      startingGold += c.gold;
      c.gold = 0;
      return c.toJSON();
    }),
  );
  return new Party({ members: hydrated, gold: startingGold });
}
