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
import { settleGear } from '../loot/equipment';
import { applyClassFeatures } from './classFeatures';
import { applySpeciesTraits } from './speciesTraits';
import { applyOriginFeat, applyVersatileFeat } from './originFeats';

export interface PartyMemberChoice {
  name: string;
  species: string;
  complexion?: string;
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
  /** Magic Initiate (from a background feat OR the Versatile pick): 2 cantrips + 1 level-1 spell +
   * the ability its spells use. Falls back to an auto-picker when absent (old saves). */
  magicInitiateCantrips?: string[];
  magicInitiateLevel1Spell?: string;
  magicInitiateAbility?: Ability;
  /** Crafter's 3 Artisan's Tools / Musician's 3 Musical Instruments (background OR Versatile). */
  featToolChoices?: string[];
  /** Human's Versatile trait: a second Origin feat of choice. */
  versatileFeat?: string;
  /** Spell list for a Versatile → Magic Initiate pick (Cleric | Druid | Wizard). */
  versatileMagicList?: string;
  /** Three skill picks for a Versatile → Skilled pick. */
  versatileSkillChoices?: string[];
  /** Fighter/Paladin/Ranger Fighting Style. Unset falls back to applyClassFeatures's hardcoded
   *  default ('defense' for Fighter/Paladin, 'archery' for Ranger). */
  fightingStyle?: 'defense' | 'dueling' | 'archery' | 'great-weapon' | 'protection';
  /** Subclass name. SRD 2024 has one per class, so this is normally left unset and
   *  `applyClassFeatures` auto-assigns it at level 3; set it only to override. */
  subclass?: string;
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
  // Fighting Style: seed featureState before applyClassFeatures runs (in hydrateMember) --
  // applyClassFeatures preserves an existing featureState.fightingStyle rather than
  // overwriting it (regardless of class), and only assigns its hardcoded default when unset.
  // Gate on class here too, defensively -- the wizard only offers the picker to these three,
  // but nothing downstream re-checks class before consuming featureState.fightingStyle.
  const styleEligible = ['Fighter', 'Paladin', 'Ranger'].includes(choice.class);
  const withStyle =
    choice.fightingStyle && styleEligible
      ? {
          ...options,
          featureState: { ...options.featureState, fightingStyle: choice.fightingStyle },
        }
      : options;
  return {
    ...withStyle,
    complexion: choice.complexion,
    subclass: choice.subclass ?? withStyle.subclass,
    isPlayerCharacter: true,
  };
}

/**
 * Builds one fully-hydrated Character from a choice + rolled scores: SRD build, spellcasting,
 * class features, species traits, and the origin + Versatile feats -- the exact per-member
 * sequence `createParty` runs. `c.gold` holds the PC's own starting coins (createParty pools
 * them; the creation wizard's live preview shows them). Throws if the choice is incomplete
 * (missing skill picks, an invalid ability boost, …).
 */
export async function hydrateMember(
  choice: PartyMemberChoice,
  rolledScores: AbilityScores,
  srd: SrdFinders,
): Promise<Character> {
  const c = Character.fromJSON(await createPartyMember(choice, rolledScores, srd));
  await hydrateSpellcasting(c);
  applyClassFeatures(c);
  // Species traits + origin feat run after spellcasting so lineage cantrips / Magic Initiate
  // can extend an already-built loadout (and seed one for a non-caster).
  await applySpeciesTraits(c, choice, srd);
  await applyOriginFeat(c, choice, srd);
  await applyVersatileFeat(c, choice.versatileFeat, {
    magicInitiateList: choice.versatileMagicList,
    skillChoices: choice.versatileSkillChoices,
    picks: {
      magicInitiateCantrips: choice.magicInitiateCantrips,
      magicInitiateLevel1Spell: choice.magicInitiateLevel1Spell,
      magicInitiateAbility: choice.magicInitiateAbility,
      toolChoices: choice.featToolChoices,
    },
  });
  settleGear(c);
  return c;
}

/**
 * Retrofits species traits + the background origin feat onto a party restored from a save made
 * before those systems existed. Reconstructs a minimal choice from the stored `race` /
 * `background` (no lineage / Versatile / skill sub-picks survive a save). Idempotent — skips any
 * member that already carries a `source: 'species'` trait.
 */
export async function enrichPartyTraits(party: Party, srd: SrdFinders): Promise<void> {
  for (const c of party.members) {
    if (!c.race || c.traits.some((t) => t.source === 'species')) continue;
    const choice = {
      species: c.race,
      class: c.characterClass ?? '',
      background: c.background ?? '',
    } as PartyMemberChoice;
    await applySpeciesTraits(c, choice, srd);
    if (c.background) await applyOriginFeat(c, choice, srd);
  }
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
  // Party-based play pools gold: fold each PC's starting coins into the shared purse and zero
  // their personal pouch.
  let startingGold = opts?.gold ?? 0;
  const hydrated = await Promise.all(
    choices.map(async (choice, i) => {
      const c = await hydrateMember(choice, rolledScores[i], srd);
      startingGold += c.gold;
      c.gold = 0;
      return c.toJSON();
    }),
  );
  return new Party({ members: hydrated, gold: startingGold });
}
