/**
 * Turns SRD 2024 choices (species/class/background) plus caller-resolved base ability scores into
 * a ready-to-use CharacterOptions, and resolves a level-up against a character's stored SRD
 * class/subclass. Adapted from dnd_mcp/src/characterBuilder.ts: the synchronous `fs`-backed
 * finders are replaced by an injected async `SrdFinders` (see src/engine/srdTypes.ts), so this
 * module stays in the engine layer with no dependency on the data loader. All parsing/validation
 * logic is unchanged.
 */

import {
  abilityModifier,
  type Ability,
  type AbilityScores,
  type Character,
  type CharacterOptions,
  type Resource,
} from './character';
import {
  ABILITY_KEYS,
  abilityKeyFromName,
  parseArmorClassDisplay,
  parseCoreTraitsTable,
  parseEquipmentChoice,
  parseFeatAbilityIncrease,
  parseHitDieSize,
  parseHPIncreaseTrait,
  parseSkillChoice,
  parseSpeedFeet,
  parseUnarmoredDefenseAbilities,
  splitEquipmentItems,
  extractStartingGold,
  parseLineageTable,
} from './srd2024parse';
import { findSpeciesHPTrait } from './srd2024parse';
import type {
  Open5eArmor,
  Open5eClass,
  Open5eFeat,
  Open5eFeature,
  Open5eSubclass,
  SrdFinders,
} from './srdTypes';

export type { SrdFinders } from './srdTypes';

export interface BuildCharacterOptions {
  name: string;
  species: string;
  class: string;
  background: string;
  /** Base ability scores, before the background's ability score increase is applied. */
  abilityScores: AbilityScores;
  /** Caller-resolved split of the background's +3 total (one +2/one +1, or three +1s). */
  abilityScoreIncrease: Partial<Record<Ability, number>>;
  /** SRD 2024 armor name, e.g. "Leather Armor". Omit for unarmored. */
  armor?: string;
  shield?: boolean;
  /** Skill names chosen from the class's eligible list -- must match its required count exactly. */
  skillProficiencies: string[];
  toolProficiencies?: string[];
  classEquipmentChoice: string;
  backgroundEquipmentChoice: string;
}

/** Parses a background's "Ability Scores" benefit desc into Ability keys. */
function eligibleAbilities(background: {
  name: string;
  benefits: Array<{ desc: string; type: string }>;
}): Set<Ability> {
  const benefit = background.benefits.find((b) => b.type === 'ability_score');
  if (!benefit) {
    throw new Error(`Background "${background.name}" has no ability score benefit`);
  }
  return new Set(benefit.desc.split(',').map((name) => abilityKeyFromName(name)));
}

function validateAbilityScoreIncrease(
  increase: Partial<Record<Ability, number>>,
  eligible: Set<Ability>,
): void {
  const entries = Object.entries(increase) as [Ability, number][];
  let total = 0;
  for (const [ability, amount] of entries) {
    if (!eligible.has(ability)) {
      throw new Error(
        `"${ability}" is not an eligible ability for this background (eligible: ${[...eligible].join(', ')})`,
      );
    }
    if (amount > 2) {
      throw new Error(`Ability score increase for "${ability}" cannot exceed +2, got +${amount}`);
    }
    total += amount;
  }
  if (total !== 3) {
    throw new Error(
      `Ability score increases must total +3 (one +2/one +1, or three +1s), got +${total}`,
    );
  }
}

function applyAbilityScoreIncrease(
  base: AbilityScores,
  increase: Partial<Record<Ability, number>>,
): AbilityScores {
  const result = { ...base };
  for (const [ability, amount] of Object.entries(increase) as [Ability, number][]) {
    result[ability] += amount;
  }
  return result;
}

async function resolveBackgroundFeat(
  background: { benefits: Array<{ desc: string; type: string }> },
  srd: SrdFinders,
): Promise<string | undefined> {
  const benefit = background.benefits.find((b) => b.type === 'feat');
  if (!benefit) {
    return undefined;
  }
  const candidateName = benefit.desc.replace(/\s*\(.*\)\s*$/, '').trim();
  try {
    return (await srd.findFeat(candidateName)).name;
  } catch {
    return benefit.desc;
  }
}

function unarmoredDefenseAbilities(classData: Open5eClass): Ability[] | undefined {
  const feature = classData.features.find((f) => f.name === 'Unarmored Defense');
  return feature ? parseUnarmoredDefenseAbilities(feature.desc) : undefined;
}

function computeArmorClass(
  classData: Open5eClass,
  scores: AbilityScores,
  armor?: Open5eArmor,
  shield?: Open5eArmor,
): number {
  let ac: number;
  if (armor) {
    const dexModifier = abilityModifier(scores.dex);
    const parsed = parseArmorClassDisplay(armor.ac_display);
    const appliedDex = parsed.dexBonus
      ? parsed.maxBonus !== undefined
        ? Math.min(dexModifier, parsed.maxBonus)
        : dexModifier
      : 0;
    ac = parsed.base + appliedDex;
  } else {
    const unarmoredAbilities = unarmoredDefenseAbilities(classData);
    ac = unarmoredAbilities
      ? 10 + unarmoredAbilities.reduce((sum, a) => sum + abilityModifier(scores[a]), 0)
      : 10 + abilityModifier(scores.dex);
  }
  if (shield) {
    ac += parseArmorClassDisplay(shield.ac_display).base;
  }
  return ac;
}

/** SRD 2024 body armor by lowercase name: base AC, and the most DEX that counts on top of it. */
export const ARMOR_AC: Record<string, [base: number, maxDex: number]> = {
  breastplate: [14, 2],
  'chain mail': [16, 0],
  'chain shirt': [13, 2],
  'half plate armor': [15, 2],
  'hide armor': [12, 2],
  'leather armor': [11, Infinity],
  'padded armor': [11, Infinity],
  'plate armor': [18, 0],
  'ring mail': [14, 0],
  'scale mail': [14, 2],
  'splint armor': [17, 0],
  'studded leather armor': [12, Infinity],
};

/** Strips a leading article / quantity and a trailing parenthetical, lowercased, for matching. */
export function normaliseKitItem(raw: string): string {
  return raw
    .replace(/^\s*(?:a|an|the)\s+/i, '')
    .replace(/^\s*\d+\s+/, '')
    .replace(/\s*\(.*\)\s*$/, '')
    .trim()
    .toLowerCase();
}

/** The body-armor name and whether a shield appears among a resolved kit's item strings. */
function kitArmorPieces(items: string[]): { armorName?: string; hasShield: boolean } {
  let armorName: string | undefined;
  let hasShield = false;
  for (const raw of items) {
    const n = normaliseKitItem(raw);
    if (n === 'shield') hasShield = true;
    else if (!armorName && ARMOR_AC[n]) armorName = n;
  }
  return { armorName, hasShield };
}

function coreTraitsTable(classData: Open5eClass): Record<string, string> {
  const feature = classData.features.find((f) => f.feature_type === 'CORE_TRAITS_TABLE');
  if (!feature) {
    throw new Error(`Class "${classData.name}" has no Core Traits table`);
  }
  return parseCoreTraitsTable(feature.desc);
}

function matchOption(input: string, options: string[]): string {
  const found = options.find((o) => o.trim().toLowerCase() === input.trim().toLowerCase());
  if (!found) {
    throw new Error(`"${input}" is not one of the eligible options: ${options.join(', ')}`);
  }
  return found;
}

function resolveSkillProficiencies(
  chosen: string[],
  choice: { count: number; options: string[] },
): string[] {
  if (chosen.length !== choice.count) {
    throw new Error(`Expected exactly ${choice.count} skill proficiencies, got ${chosen.length}`);
  }
  const resolved = chosen.map((c) => matchOption(c, choice.options));
  if (new Set(resolved).size !== resolved.length) {
    throw new Error(`Duplicate skill proficiency chosen: ${chosen.join(', ')}`);
  }
  return resolved;
}

function resolveEquipmentChoice(letter: string, options: Record<string, string>): string {
  const key = letter.trim().toUpperCase();
  const text = options[key];
  if (!text) {
    throw new Error(
      `"${letter}" is not a valid equipment option (valid: ${Object.keys(options).join(', ')})`,
    );
  }
  return text;
}

function backgroundFixedSkills(background: {
  benefits: Array<{ desc: string; type: string }>;
}): string[] {
  const benefit = background.benefits.find((b) => b.type === 'skill_proficiency');
  if (!benefit) {
    return [];
  }
  return benefit.desc
    .split(/\s+and\s+/i)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Builds a CharacterOptions from SRD 2024 species/class/background choices. Level 1 only. */
export async function buildCharacterFromSRD(
  options: BuildCharacterOptions,
  srd: SrdFinders,
): Promise<CharacterOptions> {
  const background = await srd.findBackground(options.background);
  validateAbilityScoreIncrease(options.abilityScoreIncrease, eligibleAbilities(background));
  const finalScores = applyAbilityScoreIncrease(
    options.abilityScores,
    options.abilityScoreIncrease,
  );

  const speciesData = await srd.findSpecies(options.species);
  const speedTrait = speciesData.traits.find((t) => t.name === 'Speed');
  if (!speedTrait) {
    throw new Error(`Species "${options.species}" has no Speed trait`);
  }
  const speed = parseSpeedFeet(speedTrait.desc);
  const hpTrait = findSpeciesHPTrait(speciesData.traits);
  const speciesHPBonus = hpTrait ? parseHPIncreaseTrait(hpTrait.desc).atCreation : 0;

  const classData = await srd.findClass(options.class);
  const hitDie = parseHitDieSize(classData.hit_dice);
  const maxHP = hitDie + abilityModifier(finalScores.con) + speciesHPBonus;
  const savingThrowProficiencies = classData.saving_throws.map((s) => abilityKeyFromName(s.name));

  const traits = coreTraitsTable(classData);
  const skillChoice = parseSkillChoice(traits['Skill Proficiencies']);
  const chosenSkills = resolveSkillProficiencies(options.skillProficiencies, skillChoice);
  const fixedSkills = backgroundFixedSkills(background).filter((s) => !chosenSkills.includes(s));
  const fixedProficiencyRows = ['Weapon Proficiencies', 'Armor Training', 'Tool Proficiencies']
    .filter((label) => traits[label])
    .map((label) => `${label}: ${traits[label]}`);
  const backgroundTool = background.benefits.find((b) => b.type === 'tool_proficiency');
  const proficiencies = [
    ...chosenSkills,
    ...fixedSkills,
    ...fixedProficiencyRows,
    ...(backgroundTool ? [backgroundTool.desc] : []),
    ...(options.toolProficiencies ?? []),
  ];

  const classEquipment = resolveEquipmentChoice(
    options.classEquipmentChoice,
    parseEquipmentChoice(traits['Starting Equipment']),
  );
  const backgroundEquipmentBenefit = background.benefits.find((b) => b.type === 'equipment');
  if (!backgroundEquipmentBenefit) {
    throw new Error(`Background "${background.name}" has no equipment benefit`);
  }
  const backgroundEquipment = resolveEquipmentChoice(
    options.backgroundEquipmentChoice,
    parseEquipmentChoice(backgroundEquipmentBenefit.desc),
  );

  const seededResource = await seedClassResource(classData, 1);

  // SRD equipment options bundle a coin amount ("...and 4 GP", or a bare "155 GP"). Pull it out
  // of the item list and surface it as starting gold rather than a phantom inventory entry.
  const { items: startingItems, gold: startingGold } = extractStartingGold([
    ...splitEquipmentItems(classEquipment),
    ...splitEquipmentItems(backgroundEquipment),
  ]);

  // Armor worn: an explicit "Armor (optional)" choice wins; otherwise fall back to whatever body
  // armor / shield the class or background kit handed out, so a Fighter who took the Chain Mail
  // kit enters at AC 16 instead of unarmored.
  const kitArmor = kitArmorPieces(startingItems);
  const armorName = options.armor ?? kitArmor.armorName;
  const armorData = armorName ? await srd.findArmor(armorName) : undefined;
  const shieldData =
    options.shield || kitArmor.hasShield ? await srd.findArmor('Shield') : undefined;
  const ac = computeArmorClass(classData, finalScores, armorData, shieldData);
  // Armor picked outside the kit has to be carried too, or it could never be taken off.
  const inKit = (name: string) =>
    startingItems.some((i) => normaliseKitItem(i) === normaliseKitItem(name));
  const chosenArmor = [
    ...(options.armor && !inKit(options.armor) ? [options.armor] : []),
    ...(options.shield && !kitArmor.hasShield ? ['Shield'] : []),
  ];

  return {
    name: options.name,
    abilityScores: finalScores,
    maxHP,
    ac,
    race: speciesData.name,
    characterClass: classData.name,
    background: background.name,
    backgroundFeat: await resolveBackgroundFeat(background, srd),
    level: 1,
    speed,
    gold: startingGold,
    proficiencies,
    savingThrowProficiencies,
    inventory: [...startingItems, ...chosenArmor].map((name) => {
      const n = normaliseKitItem(name);
      if (n === 'shield') return { name, equipped: true, slot: 'shield' as const };
      if (ARMOR_AC[n]) {
        return { name, equipped: n === normaliseKitItem(armorName!), slot: 'armor' as const };
      }
      return { name, equipped: true };
    }),
    resources: [
      ...(seededResource ? [{ ...seededResource, current: seededResource.max }] : []),
      ...(classData.name === 'Bard'
        ? [
            {
              ...bardicInspirationResource(finalScores.cha),
              current: Math.max(1, abilityModifier(finalScores.cha)),
            },
          ]
        : []),
    ],
  };
}

function subclassGrantLevel(classData: Open5eClass): number {
  const feature = classData.features.find((f) => /subclass/i.test(f.name));
  return feature?.gained_at[0]?.level ?? 3;
}

function featuresAtLevel(features: Open5eFeature[], level: number): string[] {
  return features.filter((f) => f.gained_at.some((g) => g.level === level)).map((f) => f.name);
}

/** Resolves every CLASS_TABLE_DATA feature to its value at `level`: the highest-level row at or below `level`. */
function classTableValuesAtLevel(features: Open5eFeature[], level: number): Record<string, string> {
  const result: Record<string, string> = {};
  for (const f of features) {
    if (f.feature_type !== 'CLASS_TABLE_DATA' || !f.data_for_class_table) continue;
    const applicable = f.data_for_class_table.filter((row) => row.level <= level);
    if (applicable.length === 0) continue;
    result[f.name] = applicable.reduce((a, b) => (b.level > a.level ? b : a)).column_value;
  }
  return result;
}

/**
 * Auto-derived numeric class-feature progressions at a given level. Takes the class record (and
 * optionally the subclass record) rather than names, so no SRD lookup happens here.
 */
export function classFeatureProgressionsAtLevel(
  classData: Open5eClass,
  level: number,
  subclassData?: Open5eSubclass,
): Record<string, string> {
  const progressions = classTableValuesAtLevel(classData.features, level);
  if (subclassData) {
    Object.assign(progressions, classTableValuesAtLevel(subclassData.features, level));
  }
  return progressions;
}

const CLASS_RESOURCES: Record<
  string,
  { resourceName: string; tableColumn: string; recharge: Resource['recharge'] }
> = {
  Barbarian: { resourceName: 'Rage', tableColumn: 'Rages', recharge: 'both' },
  Cleric: { resourceName: 'Channel Divinity', tableColumn: 'Channel Divinity', recharge: 'both' },
  Fighter: { resourceName: 'Second Wind', tableColumn: 'Second Wind', recharge: 'both' },
  Monk: { resourceName: 'Focus Points', tableColumn: 'Focus Points', recharge: 'both' },
  Paladin: { resourceName: 'Channel Divinity', tableColumn: 'Channel Divinity', recharge: 'both' },
  Sorcerer: {
    resourceName: 'Sorcery Points',
    tableColumn: 'Sorcery Points',
    recharge: 'longRest',
  },
};

/**
 * Bard Bardic Inspiration: uses = CHA modifier (minimum 1). Unlike every other CLASS_RESOURCES
 * entry, this isn't a CLASS_TABLE_DATA column in the SRD data (Bard's table only carries the
 * Bardic Die size, not a use count) -- it's ability-score-driven, so it's seeded separately from
 * seedClassResource() at both creation and every level-up (a CHA-boosting ASI raises the max).
 */
function bardicInspirationResource(chaScore: number): {
  name: string;
  max: number;
  recharge: Resource['recharge'];
} {
  return { name: 'Bardic Inspiration', max: Math.max(1, abilityModifier(chaScore)), recharge: 'both' };
}

/** Resolves a class's spendable resource pool (name, max, recharge) at a level, or undefined. Takes records. */
export async function seedClassResource(
  classData: Open5eClass,
  level: number,
  subclassData?: Open5eSubclass,
): Promise<{ name: string; max: number; recharge: Resource['recharge'] } | undefined> {
  const entry = CLASS_RESOURCES[classData.name];
  if (!entry) return undefined;
  const progressions = classFeatureProgressionsAtLevel(classData, level, subclassData);
  const value = progressions[entry.tableColumn];
  if (value === undefined) return undefined;
  return { name: entry.resourceName, max: parseInt(value, 10), recharge: entry.recharge };
}

function featGrantedAtLevel(classData: Open5eClass, level: number): boolean {
  return classData.features.some(
    (f) =>
      /ability score improvement|epic boon/i.test(f.name) &&
      f.gained_at.some((g) => g.level === level),
  );
}

function validateFeatAbilityScoreIncrease(
  character: Character,
  increase: Partial<Record<Ability, number>>,
): void {
  const entries = Object.entries(increase) as [Ability, number][];
  if (entries.length === 1) {
    if (entries[0][1] !== 2) {
      throw new Error(
        `A single ability score increase from this feat must be exactly +2, got +${entries[0][1]}`,
      );
    }
  } else if (entries.length === 2) {
    const bad = entries.find(([, amount]) => amount !== 1);
    if (bad) {
      throw new Error(
        `A two-ability split from this feat must be +1 each, got "${bad[0]}": +${bad[1]}`,
      );
    }
  } else {
    throw new Error(
      `This feat's ability score increase must be one ability +2, or two abilities +1 each -- got ${entries.length} entries`,
    );
  }
  for (const [ability, amount] of entries) {
    const resulting = character.abilityScores[ability] + amount;
    if (resulting > 20) {
      throw new Error(
        `"${ability}" would exceed 20 (currently ${character.abilityScores[ability]}, +${amount})`,
      );
    }
  }
}

function applyHalfFeatIncrease(
  character: Character,
  featData: Open5eFeat,
  featAbilityChoice: Ability | undefined,
): void {
  const increase = parseFeatAbilityIncrease(featData.benefits);
  if (!increase) {
    if (featAbilityChoice) {
      throw new Error(
        `"${featData.name}" has no built-in ability score increase -- featAbilityChoice doesn't apply`,
      );
    }
    return;
  }

  if (increase.requiresSavingThrowGap) {
    const eligible = ABILITY_KEYS.filter(
      (a) => !(character.savingThrowProficiencies ?? []).includes(a),
    );
    if (eligible.length === 0) {
      throw new Error(
        `"${featData.name}" requires an ability "${character.name}" lacks saving throw proficiency in, but they're proficient in all six.`,
      );
    }
    if (!featAbilityChoice) {
      throw new Error(
        `"${featData.name}" requires featAbilityChoice -- one of: ${eligible.join(', ')}`,
      );
    }
    if (!eligible.includes(featAbilityChoice)) {
      throw new Error(
        `"${featAbilityChoice}" isn't eligible for "${featData.name}" -- choose one of: ${eligible.join(', ')}`,
      );
    }
    if (character.abilityScores[featAbilityChoice] < 20) {
      character.abilityScores[featAbilityChoice] += 1;
    }
    character.savingThrowProficiencies = [
      ...(character.savingThrowProficiencies ?? []),
      featAbilityChoice,
    ];
    return;
  }

  if (increase.abilities.length === 1) {
    const [ability] = increase.abilities;
    if (featAbilityChoice && featAbilityChoice !== ability) {
      throw new Error(
        `"${featData.name}" only grants +1 to "${ability}" -- featAbilityChoice "${featAbilityChoice}" doesn't apply`,
      );
    }
    if (character.abilityScores[ability] < 20) {
      character.abilityScores[ability] += 1;
    }
    return;
  }

  if (!featAbilityChoice) {
    throw new Error(
      `"${featData.name}" grants +1 to one of: ${increase.abilities.join(', ')} -- pass featAbilityChoice`,
    );
  }
  if (!increase.abilities.includes(featAbilityChoice)) {
    throw new Error(
      `"${featAbilityChoice}" isn't one of "${featData.name}"'s eligible abilities: ${increase.abilities.join(', ')}`,
    );
  }
  if (character.abilityScores[featAbilityChoice] < 20) {
    character.abilityScores[featAbilityChoice] += 1;
  }
}

export interface LevelUpResult {
  newLevel: number;
  hpGained: number;
  newProficiencyBonus: number;
  xpForNextLevel: number | null;
  newLevelFeatures: string[];
  classFeatureProgressions: Record<string, string>;
}

/** "Faerie Fire" -> "faerie-fire". */
function spellSlug(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

/**
 * Elven Lineage / Fiendish Legacy grant a higher-level spell at character levels 3 and 5, always
 * prepared and castable once per long rest without a slot. Modelled by adding the spell to
 * `spellsPrepared` and, for a character with no slots of their own, a single bonus level-2 slot
 * (enough for any of the lineage spells, which are level 1-2).
 */
function grantLineageSpellAtLevel(
  character: Character,
  speciesData: { traits: Array<{ name: string; desc: string }> },
  level: number,
): void {
  if (level !== 3 && level !== 5) return;
  const tableTrait = speciesData.traits.find((t) => parseLineageTable(t.desc).length > 0);
  const pick = character.traits.find((t) => /^(Elven Lineage|Fiendish Legacy): /.test(t.name));
  if (!tableTrait || !pick) return;
  const rowName = pick.name.split(': ')[1];
  const row = parseLineageTable(tableTrait.desc).find((r) => r.name === rowName);
  const spellName = level === 3 ? row?.level3 : row?.level5;
  if (!spellName) return;
  const slug = spellSlug(spellName);
  character.spellsPrepared = [...new Set([...(character.spellsPrepared ?? []), slug])];
  const hasOwnSlots = (character.spellSlotsMax ?? []).some((n) => n > 0);
  if (!hasOwnSlots) {
    const max = [...(character.spellSlotsMax ?? [])];
    const cur = [...(character.spellSlots ?? [])];
    while (max.length < 3) max.push(0);
    while (cur.length < 3) cur.push(0);
    max[2] += 1;
    cur[2] += 1;
    character.spellSlotsMax = max;
    character.spellSlots = cur;
    character.spellSlotRecharge = character.spellSlotRecharge ?? 'longRest';
  }
}

/** Resolves a level-up against a character's stored SRD class (and, once chosen, subclass). */
export async function resolveLevelUp(
  character: Character,
  options: {
    hitDieSize?: number;
    roll?: boolean;
    subclass?: string;
    featChoice?: string;
    abilityScoreIncrease?: Partial<Record<Ability, number>>;
    featAbilityChoice?: Ability;
  },
  srd: SrdFinders,
): Promise<LevelUpResult> {
  if (!character.characterClass) {
    if (options.hitDieSize === undefined) {
      throw new Error(
        `"${character.name}" has no characterClass set -- pass hitDieSize explicitly.`,
      );
    }
    const summary = character.levelUp(options.hitDieSize, { roll: options.roll });
    return { ...summary, newLevelFeatures: [], classFeatureProgressions: {} };
  }

  const classData = await srd.findClass(character.characterClass);
  const summary = character.levelUp(parseHitDieSize(classData.hit_dice), { roll: options.roll });

  if (character.race) {
    const speciesData = await srd.findSpecies(character.race);
    const hpTrait = findSpeciesHPTrait(speciesData.traits);
    const perLevel = hpTrait ? parseHPIncreaseTrait(hpTrait.desc).perLevel : 0;
    if (perLevel > 0) {
      character.maxHP += perLevel;
      character.hp += perLevel;
      summary.hpGained += perLevel;
    }
    grantLineageSpellAtLevel(character, speciesData, summary.newLevel);
  }

  // Tough (origin feat): +2 max HP on every level gained after taking it.
  if ((character.feats ?? []).includes('Tough')) {
    character.maxHP += 2;
    character.hp += 2;
    summary.hpGained += 2;
  }

  if (options.subclass) {
    const subclassData = await srd.findSubclass(options.subclass);
    if (subclassData.subclass_of.name !== character.characterClass) {
      throw new Error(
        `"${options.subclass}" is a subclass of "${subclassData.subclass_of.name}", not "${character.characterClass}"`,
      );
    }
    const grantLevel = subclassGrantLevel(classData);
    if (summary.newLevel !== grantLevel) {
      throw new Error(
        `"${character.characterClass}" grants its subclass at level ${grantLevel}, not ${summary.newLevel}`,
      );
    }
    character.subclass = subclassData.name;
  }

  if (options.featChoice) {
    if (!featGrantedAtLevel(classData, summary.newLevel)) {
      throw new Error(
        `"${character.characterClass}" doesn't grant a feat choice at level ${summary.newLevel}`,
      );
    }
    const featData = await srd.findFeat(options.featChoice);
    const resolvedFeatName = featData.name;
    if (resolvedFeatName === 'Ability Score Improvement') {
      if (!options.abilityScoreIncrease) {
        throw new Error(`"Ability Score Improvement" requires an abilityScoreIncrease`);
      }
      validateFeatAbilityScoreIncrease(character, options.abilityScoreIncrease);
      for (const [ability, amount] of Object.entries(options.abilityScoreIncrease) as [
        Ability,
        number,
      ][]) {
        character.abilityScores[ability] += amount;
      }
    } else if (options.abilityScoreIncrease) {
      throw new Error(
        `abilityScoreIncrease only applies to the "Ability Score Improvement" feat, not "${resolvedFeatName}"`,
      );
    } else {
      applyHalfFeatIncrease(character, featData, options.featAbilityChoice);
    }
    character.addFeat(resolvedFeatName);
  }

  const subclassData = character.subclass ? await srd.findSubclass(character.subclass) : undefined;
  const newLevelFeatures = [
    ...featuresAtLevel(classData.features, summary.newLevel),
    ...(subclassData ? featuresAtLevel(subclassData.features, summary.newLevel) : []),
  ];
  const classFeatureProgressions = classFeatureProgressionsAtLevel(
    classData,
    summary.newLevel,
    subclassData,
  );

  const seededResource = await seedClassResource(classData, summary.newLevel, subclassData);
  if (seededResource) {
    character.addResource(seededResource.name, seededResource.max, seededResource.recharge);
  }
  if (classData.name === 'Bard') {
    const r = bardicInspirationResource(character.abilityScores.cha);
    character.addResource(r.name, r.max, r.recharge);
  }

  return { ...summary, newLevelFeatures, classFeatureProgressions };
}
