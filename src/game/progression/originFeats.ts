/**
 * Origin-feat application. 2024 backgrounds each grant one Origin feat (the `benefits[].type ===
 * 'feat'` row); Humans also pick a second one via their Versatile trait. This module adds a feat
 * to `character.feats` and wires the mechanics the engine can carry:
 *
 *   - Tough           -> +2 max HP per level at creation (grown per level in resolveLevelUp)
 *   - Alert           -> +PB to initiative   (read from character.feats where initiative is rolled)
 *   - Savage Attacker -> reroll weapon damage once/turn (read in resolvePcAttack)
 *   - Lucky           -> a "Luck" resource pool of PB, long-rest recharge
 *   - Magic Initiate  -> the player's 2 cantrips + 1 level-1 spell + spellcasting ability (or the
 *                        auto-picker when picks are absent — old saves / headless tests); non-casters
 *                        also get a single L1 slot for the free cast, and the chosen ability is
 *                        recorded on a trait `resolveSpell` reads
 *   - Skilled         -> 3 chosen skill proficiencies
 *   - Crafter/Musician -> 3 chosen Artisan's Tools / Musical Instruments as proficiencies; Crafter
 *                        also grants a party-wide 20% shop discount (read in `GameStateManager`)
 *   - Healer          -> a "Healer's Kit" resource (PB uses / long rest) spent by the in-combat
 *                        `healKit` action (`CombatSession`)
 *
 * `FEAT_CHOICES` declares what each sub-choice feat still needs the player to pick; the creation
 * wizard and its validation both read it. Recorded only (no mechanical hook yet): Musician's
 * non-rest riders, Tavern Brawler's shove. See featureCoverage.md.
 *
 * @module game/progression/originFeats
 */

import type { Ability, Character } from '../../engine/character';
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

/** SRD 2024 Artisan's Tools — Crafter picks 3. */
export const ARTISANS_TOOLS = [
  "Alchemist's Supplies",
  "Brewer's Supplies",
  "Calligrapher's Supplies",
  "Carpenter's Tools",
  "Cartographer's Tools",
  "Cobbler's Tools",
  "Cook's Utensils",
  "Glassblower's Tools",
  "Jeweler's Tools",
  "Leatherworker's Tools",
  "Mason's Tools",
  "Painter's Supplies",
  "Potter's Tools",
  "Smith's Tools",
  "Tinker's Tools",
  "Weaver's Tools",
  "Woodcarver's Tools",
] as const;

/** SRD 2024 Musical Instruments — Musician picks 3. */
export const MUSICAL_INSTRUMENTS = [
  'Bagpipes',
  'Drum',
  'Dulcimer',
  'Flute',
  'Horn',
  'Lute',
  'Lyre',
  'Pan Flute',
  'Shawm',
  'Viol',
] as const;

export interface FeatChoiceSpec {
  /** Magic Initiate: 2 cantrips + 1 level-1 spell drawn from one of `spellLists`. */
  cantrips?: number;
  level1Spells?: number;
  /** Spell-list options; a background feat fixes the list, Versatile lets the player pick. */
  spellLists?: string[];
  /** Magic Initiate lets the player pick which ability the granted spells use. */
  needsSpellcastingAbility?: boolean;
  /** Crafter / Musician: N tool proficiencies chosen from `toolOptions`. */
  tools?: number;
  toolOptions?: readonly string[];
}

/** What a feat still needs the player to choose. The wizard and validation both read this. */
export const FEAT_CHOICES: Record<string, FeatChoiceSpec> = {
  'Magic Initiate': {
    cantrips: 2,
    level1Spells: 1,
    spellLists: ['Cleric', 'Druid', 'Wizard'],
    needsSpellcastingAbility: true,
  },
  Crafter: { tools: 3, toolOptions: ARTISANS_TOOLS },
  Musician: { tools: 3, toolOptions: MUSICAL_INSTRUMENTS },
};

/** Structured picks the player made for a sub-choice feat (background or Versatile path). */
export interface FeatPicks {
  magicInitiateCantrips?: string[];
  magicInitiateLevel1Spell?: string;
  magicInitiateAbility?: Ability;
  toolChoices?: string[];
}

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
async function grantMagicInitiate(
  character: Character,
  listClass: string,
  picks?: FeatPicks,
): Promise<void> {
  const isCaster =
    (character.spellSlotsMax ?? []).some((n) => n > 0) ||
    (character.cantripsKnown ?? []).length > 0;

  // Use the player's picks when supplied; fall back to the auto-picker (old saves, headless tests).
  const chosenCantrips = picks?.magicInitiateCantrips?.length
    ? picks.magicInitiateCantrips
    : await pickSpells(listClass, { level: 0, count: 2, exclude: character.cantripsKnown });
  const chosenLvl1 = picks?.magicInitiateLevel1Spell
    ? [picks.magicInitiateLevel1Spell]
    : await pickSpells(listClass, { level: 1, count: 1, exclude: character.spellsPrepared });

  character.cantripsKnown = uniq([...(character.cantripsKnown ?? []), ...chosenCantrips]);
  character.spellsPrepared = uniq([...(character.spellsPrepared ?? []), ...chosenLvl1]);

  if (!isCaster) {
    // A non-caster needs a slot to cast the prepared spell once per long rest.
    character.spellSlotsMax = [0, 1];
    character.spellSlots = [0, 1];
    character.spellSlotRecharge = 'longRest';
    // Record the ability its attack roll / save DC use — read by resolveSpell for non-class casters
    // (same trait channel the species lineages use).
    if (picks?.magicInitiateAbility) {
      character.addTrait({
        name: 'Magic Initiate Spellcasting',
        source: 'feat',
        spellcastingAbility: picks.magicInitiateAbility,
      });
    }
  }
}

/** Applies a feat's wired mechanics by name. Caller is responsible for the `addFeat` + guard. */
async function applyFeatMechanics(
  character: Character,
  feat: string,
  opts: {
    magicInitiateList?: string;
    skillChoices?: string[];
    picks?: FeatPicks;
  },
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
      if (opts.magicInitiateList)
        await grantMagicInitiate(character, opts.magicInitiateList, opts.picks);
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
    case 'Crafter':
    case 'Musician': {
      // The 20% shop discount (Crafter) is read from character.feats by GameStateManager; here we
      // record the 3 chosen tool / instrument proficiencies.
      for (const tool of (opts.picks?.toolChoices ?? []).slice(0, 3)) addProficiency(character, tool);
      break;
    }
    // Alert + Savage Attacker are read directly from character.feats by the combat / initiative
    // code; Tavern Brawler is wired via resolvePrimaryWeapon.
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
  choice: Pick<
    PartyMemberChoice,
    | 'background'
    | 'originSkillChoices'
    | 'magicInitiateCantrips'
    | 'magicInitiateLevel1Spell'
    | 'magicInitiateAbility'
    | 'featToolChoices'
  >,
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
    picks: {
      magicInitiateCantrips: choice.magicInitiateCantrips,
      magicInitiateLevel1Spell: choice.magicInitiateLevel1Spell,
      magicInitiateAbility: choice.magicInitiateAbility,
      toolChoices: choice.featToolChoices,
    },
  });
}

/**
 * Human's Versatile trait: a second, freely-chosen Origin feat. Magic Initiate / Skilled carry a
 * sub-choice (spell list / 3 skills) the wizard collects separately.
 */
export async function applyVersatileFeat(
  character: Character,
  featName?: string,
  sub?: { magicInitiateList?: string; skillChoices?: string[]; picks?: FeatPicks },
): Promise<void> {
  if (!featName || (character.feats ?? []).includes(featName)) return;
  character.addFeat(featName);
  await applyFeatMechanics(character, featName, {
    magicInitiateList: sub?.magicInitiateList,
    skillChoices: sub?.skillChoices,
    picks: sub?.picks,
  });
}
