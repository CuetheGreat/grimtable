/**
 * Origin-feat application. 2024 backgrounds each grant one Origin feat (the `benefits[].type ===
 * 'feat'` row); `buildCharacterFromSRD` already records its name on `character.backgroundFeat`.
 * This module adds the feat to `character.feats` and wires the mechanics the engine can carry:
 *
 *   - Tough           -> +2 max HP per level at creation (grown per level in resolveLevelUp)
 *   - Alert           -> +PB to initiative   (read from character.feats where initiative is rolled)
 *   - Savage Attacker -> reroll weapon damage once/turn (read in resolvePcAttack)
 *   - Lucky           -> a "Luck" resource pool of PB, long-rest recharge
 *   - Magic Initiate  -> 2 cantrips + 1 level-1 spell from the chosen list, plus one bonus L1 slot
 *   - Skilled         -> 3 chosen skill proficiencies
 *
 * Recorded only (no mechanical hook yet): Crafter, Musician, Healer, Tavern Brawler. See
 * featureCoverage.md.
 *
 * @module game/progression/originFeats
 */

import type { Character } from '../../engine/character';
import type { SrdFinders } from '../../engine/srdTypes';
import { pickSpells } from './hydrateSpellcasting';
import type { PartyMemberChoice } from './createParty';

/** "Magic Initiate (Cleric)" -> { feat: "Magic Initiate", list: "Cleric" }. */
function parseFeatBenefit(desc: string): { feat: string; list?: string } {
  const m = /^(.*?)\s*\(([^)]+)\)\s*$/.exec(desc.trim());
  return m ? { feat: m[1].trim(), list: m[2].trim() } : { feat: desc.trim() };
}

function uniq(xs: string[]): string[] {
  return [...new Set(xs)];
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
      if (list) await grantMagicInitiate(character, list);
      break;
    }
    case 'Skilled': {
      for (const skill of (choice.originSkillChoices ?? []).slice(0, 3)) {
        character.proficiencies = character.proficiencies ?? [];
        if (skill && !character.proficiencies.includes(skill)) character.proficiencies.push(skill);
      }
      break;
    }
    // Alert + Savage Attacker are read directly from character.feats by the combat/initiative
    // code; no stored state to set here.
    default:
      break;
  }
}
