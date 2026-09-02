/**
 * Origin-feat application. 2024 backgrounds each grant one Origin feat (the `benefits[].type ===
 * 'feat'` row); Humans also pick a second one via their Versatile trait. This module adds a feat
 * to `character.feats` and wires the mechanics the engine can carry:
 *
 *   - Tough           -> +2 max HP per level at creation (grown per level in resolveLevelUp)
 *   - Alert           -> +PB to initiative   (read from character.feats where initiative is rolled)
 *   - Savage Attacker -> reroll weapon damage once/turn (read in resolvePcAttack)
 *   - Lucky           -> a "Luck" resource pool of PB, long-rest recharge
 *   - Magic Initiate  -> 2 cantrips + 1 level-1 spell from the chosen list (skipping ones already
 *                        known); non-casters also get a single L1 slot for the free cast
 *   - Skilled         -> 3 chosen skill proficiencies (from the background grant only)
 *   - Healer          -> a "Healer's Kit" resource (PB uses / long rest) spent by the in-combat
 *                        `healKit` action (`CombatSession`)
 *   - Crafter         -> a party-wide 20% discount on shop stock (applied in `GameStateManager`
 *                        when a shop is rolled)
 *
 * Recorded only (no mechanical hook yet): Musician's non-rest riders, Tavern Brawler's shove, and
 * any of the sub-choice feats (Magic Initiate, Skilled) taken via Versatile where the wizard
 * doesn't collect the sub-choice. See featureCoverage.md.
 *
 * @module game/progression/originFeats
 */

import type { Character } from '../../engine/character';
import type { SrdFinders } from '../../engine/srdTypes';
import { pickSpells } from './hydrateSpellcasting';
import type { PartyMemberChoice } from './createParty';

/** The 2024 SRD Origin feats -- the pool a Human's Versatile trait chooses from. */
export const ORIGIN_FEATS = [
  'Alert',
  'Crafter',
  'Healer',
  'Lucky',
  'Magic Initiate',
  'Musician',
  'Savage Attacker',
  'Skilled',
  'Tavern Brawler',
  'Tough',
] as const;

/** "Magic Initiate (Cleric)" -> { feat: "Magic Initiate", list: "Cleric" }. */
function parseFeatBenefit(desc: string): { feat: string; list?: string } {
  const m = /^(.*?)\s*\(([^)]+)\)\s*$/.exec(desc.trim());
  return m ? { feat: m[1].trim(), list: m[2].trim() } : { feat: desc.trim() };
}

function uniq(xs: string[]): string[] {
  return [...new Set(xs)];
}

function addProficiency(character: Character, skill: string): void {
  if (!skill) return;
  character.proficiencies = character.proficiencies ?? [];
  if (!character.proficiencies.includes(skill)) character.proficiencies.push(skill);
}

/**
 * Magic Initiate. For a NON-caster it seeds a tiny loadout: 2 cantrips + 1 level-1 spell from
 * `listClass`, plus a single level-1 slot (longRest recharge) modelling the once-per-long-rest
 * free cast. A full caster gets the same 2 cantrips + 1 level-1 spell (chosen from `listClass`,
 * skipping anything they already know) appended past their class-table caps, but no extra slot —
 * they cast the prepared spell from the slots they already have.
 */
async function grantMagicInitiate(character: Character, listClass: string): Promise<void> {
  const isCaster =
    (character.spellSlotsMax ?? []).some((n) => n > 0) ||
    (character.cantripsKnown ?? []).length > 0;

  const [cantrips, lvl1] = await Promise.all([
    pickSpells(listClass, { level: 0, count: 2, exclude: character.cantripsKnown }),
    pickSpells(listClass, { level: 1, count: 1, exclude: character.spellsPrepared }),
  ]);
  character.cantripsKnown = uniq([...(character.cantripsKnown ?? []), ...cantrips]);
  character.spellsPrepared = uniq([...(character.spellsPrepared ?? []), ...lvl1]);

  if (!isCaster) {
    // A non-caster needs a slot to cast the prepared spell once per long rest.
    character.spellSlotsMax = [0, 1];
    character.spellSlots = [0, 1];
    character.spellSlotRecharge = 'longRest';
  }
}

/** Applies a feat's wired mechanics by name. Caller is responsible for the `addFeat` + guard. */
async function applyFeatMechanics(
  character: Character,
  feat: string,
  opts: { magicInitiateList?: string; skillChoices?: string[] },
): Promise<void> {
  switch (feat) {
    case 'Tough': {
      const bonus = 2 * (character.level ?? 1);
      character.maxHP += bonus;
      character.hp = character.maxHP;
      break;
    }
    case 'Lucky': {
      character.addResource('Luck', character.proficiencyBonus, 'longRest');
      break;
    }
    case 'Magic Initiate': {
      if (opts.magicInitiateList) await grantMagicInitiate(character, opts.magicInitiateList);
      break;
    }
    case 'Skilled': {
      for (const skill of (opts.skillChoices ?? []).slice(0, 3)) addProficiency(character, skill);
      break;
    }
    case 'Healer': {
      // A Healer's Kit has finite uses; a PB-per-long-rest pool matches the game's other
      // creation-granted resources (Lucky, Breath Weapon). Spent by CombatSession's healKit.
      character.addResource("Healer's Kit", character.proficiencyBonus, 'longRest');
      break;
    }
    // Alert + Savage Attacker are read directly from character.feats by the combat / initiative
    // code; Crafter is read by GameStateManager when a shop is rolled; Musician / Tavern Brawler
    // are wired externally (Party rest methods / resolvePrimaryWeapon).
    default:
      break;
  }
}

/**
 * Adds the background's Origin feat to `character` and applies its wired mechanics. Idempotent:
 * a no-op if the feat is already recorded.
 */
export async function applyOriginFeat(
  character: Character,
  choice: Pick<PartyMemberChoice, 'background' | 'originSkillChoices'>,
  srd: SrdFinders,
): Promise<void> {
  const background = await srd.findBackground(choice.background);
  const benefit = background.benefits.find((b) => b.type === 'feat');
  if (!benefit) return;

  const { feat, list } = parseFeatBenefit(benefit.desc);
  if ((character.feats ?? []).includes(feat)) return;
  character.addFeat(feat);
  await applyFeatMechanics(character, feat, {
    magicInitiateList: list,
    skillChoices: choice.originSkillChoices,
  });
}

/**
 * Human's Versatile trait: a second, freely-chosen Origin feat. Magic Initiate / Skilled carry a
 * sub-choice (spell list / 3 skills) the wizard collects separately.
 */
export async function applyVersatileFeat(
  character: Character,
  featName?: string,
  sub?: { magicInitiateList?: string; skillChoices?: string[] },
): Promise<void> {
  if (!featName || (character.feats ?? []).includes(featName)) return;
  character.addFeat(featName);
  await applyFeatMechanics(character, featName, {
    magicInitiateList: sub?.magicInitiateList,
    skillChoices: sub?.skillChoices,
  });
}
