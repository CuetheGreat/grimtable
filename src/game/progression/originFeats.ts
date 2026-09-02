/**
 * Origin-feat application. 2024 backgrounds each grant one Origin feat (the `benefits[].type ===
 * 'feat'` row); Humans also pick a second one via their Versatile trait. This module adds a feat
 * to `character.feats` and wires the mechanics the engine can carry:
 *
 *   - Tough           -> +2 max HP per level at creation (grown per level in resolveLevelUp)
 *   - Alert           -> +PB to initiative   (read from character.feats where initiative is rolled)
 *   - Savage Attacker -> reroll weapon damage once/turn (read in resolvePcAttack)
 *   - Lucky           -> a "Luck" resource pool of PB, long-rest recharge
 *   - Magic Initiate  -> 2 cantrips + 1 level-1 spell from the chosen list, plus one bonus L1 slot
 *   - Skilled         -> 3 chosen skill proficiencies (from the background grant only)
 *
 * Recorded only (no mechanical hook yet): Crafter, Musician, Healer, Tavern Brawler; and any of
 * the sub-choice feats (Magic Initiate, Skilled) taken via Versatile, where the wizard doesn't
 * collect the sub-choice. See featureCoverage.md.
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
 * free cast. For a full caster the feat is recorded only — they already prepare from a class
 * list, and inflating their pristine loadout would fight `hydrateSpellcasting`'s contract. The
 * caster's +2 cantrips are a tracked coverage gap.
 */
async function grantMagicInitiate(character: Character, listClass: string): Promise<void> {
  const isCaster =
    (character.spellSlotsMax ?? []).some((n) => n > 0) ||
    (character.cantripsKnown ?? []).length > 0;
  if (isCaster) return;

  const [cantrips, lvl1] = await Promise.all([
    pickSpells(listClass, { level: 0, count: 2 }),
    pickSpells(listClass, { level: 1, count: 1 }),
  ]);
  character.cantripsKnown = uniq([...(character.cantripsKnown ?? []), ...cantrips]);
  character.spellsPrepared = uniq([...(character.spellsPrepared ?? []), ...lvl1]);
  character.spellSlotsMax = [0, 1];
  character.spellSlots = [0, 1];
  character.spellSlotRecharge = 'longRest';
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
    // Alert + Savage Attacker are read directly from character.feats by the combat / initiative
    // code; Crafter / Musician / Healer / Tavern Brawler are recorded only.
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
 * Human's Versatile trait: a second, freely-chosen Origin feat. Sub-choice feats (Magic Initiate,
 * Skilled) are recorded but not filled in -- the wizard doesn't collect their sub-choice here.
 */
export async function applyVersatileFeat(character: Character, featName?: string): Promise<void> {
  if (!featName || (character.feats ?? []).includes(featName)) return;
  character.addFeat(featName);
  await applyFeatMechanics(character, featName, {});
}
