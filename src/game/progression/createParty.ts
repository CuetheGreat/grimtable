/**
 * Headless party creation: turn a set of per-PC choices + rolled ability scores into a Party of
 * four Characters, built through the SRD character builder. The React creation wizard collects
 * the choices; this is the pure assembly step it and the tests both call.
 *
 * @module game/progression/createParty
 */

import { buildCharacterFromSRD } from '../../engine/characterBuilder';
import type { SrdFinders } from '../../engine/srdTypes';
import type { Ability, AbilityScores, CharacterOptions } from '../../engine/character';
import { Party } from '../party/Party';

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
  const members = await Promise.all(
    choices.map((choice, i) => createPartyMember(choice, rolledScores[i], srd)),
  );
  return new Party({ members, gold: opts?.gold ?? 0 });
}
