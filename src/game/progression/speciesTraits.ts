/**
 * Species trait application. Mirrors `classFeatures.ts`: rebuilds a Character's species-sourced
 * `Trait[]` from scratch (so it is safe to call more than once) and wires in the mechanics the
 * rules engine can carry today —
 *
 *   - Advantage on saves to avoid/end a condition   (Fey Ancestry, Brave, Dwarven Resilience)
 *   - Advantage on a whole ability's saves          (Gnomish Cunning)
 *   - Damage Resistance                             (Dwarven Resilience, lineage/legacy grants,
 *                                                    Draconic Ancestry)
 *   - Darkvision range                              (recorded on a trait; no lighting model yet)
 *   - Embedded skill proficiency choice             (Elf Keen Senses, Human Skillful)
 *   - Lineage / Legacy / Ancestry pick              (Elven Lineage, Fiendish Legacy, Gnomish
 *                                                    Lineage, Draconic Ancestry)
 *
 * Wired elsewhere: Relentless Endurance / Resourceful (character.ts takeDamage & longRest),
 * Adrenaline Rush (CombatSession Dash), Halfling Luck (Character.applyLuck), Giant Ancestry
 * riders (resolvePcAttack), lineage L3/L5 spells (resolveLevelUp), Breath Weapon (a
 * `Breath Weapon` resource here; the action is in CombatSession/resolveBreathWeapon). Still
 * descriptive-only: Stonecunning, Trance, Powerful Build, Naturally Stealthy. See featureCoverage.md.
 *
 * HP: Dwarven Toughness ("+1 HP now, +1 per level") is applied by `buildCharacterFromSRD` /
 * `resolveLevelUp` — this module records the trait but must NOT touch maxHP.
 *
 * @module game/progression/speciesTraits
 */

import type { Ability, Character, Trait } from '../../engine/character';
import type { Open5eSpecies, SrdFinders } from '../../engine/srdTypes';
import {
  parseLineageTable,
  parseLineageLevel1Benefit,
  parseBoldParagraphOptions,
  SKILL_NAMES,
} from '../../engine/srd2024parse';
import type { PartyMemberChoice } from './createParty';

/** Dragonborn Draconic Ancestry: dragon colour -> damage type (resistance + Breath Weapon). */
export const DRACONIC_ANCESTORS: Record<string, string> = {
  Black: 'acid',
  Blue: 'lightning',
  Brass: 'fire',
  Bronze: 'lightning',
  Copper: 'acid',
  Gold: 'fire',
  Green: 'poison',
  Red: 'fire',
  Silver: 'cold',
  White: 'cold',
};

/** Gnomish Lineage: level-1 cantrip grants. The 1/long-rest prepared spell is non-combat. */
export const GNOMISH_LINEAGES: Record<string, { cantrips: string[] }> = {
  'Forest Gnome': { cantrips: ['minor-illusion'] },
  'Rock Gnome': { cantrips: ['mending', 'prestidigitation'] },
};

/**
 * Goliath Giant Ancestry boons. The three on-a-hit rider boons (`fire`/`frost`/`hill`) are read
 * by `resolvePcAttack`; the two on-damage reaction boons (`stone-endurance` / `storm-thunder`)
 * are read by the reaction resolver now that a reaction window exists. Cloud's Jaunt (a teleport
 * effect) is still deferred — it needs a mover-mutation ReactionOutcome shape.
 */
export const GIANT_BOONS: Record<
  string,
  'fire' | 'frost' | 'hill' | 'stone-endurance' | 'storm-thunder'
> = {
  "Fire's Burn": 'fire',
  "Frost's Chill": 'frost',
  "Hill's Tumble": 'hill',
  "Stone's Endurance": 'stone-endurance',
  "Storm's Thunder": 'storm-thunder',
};

/** A species has a Giant Ancestry pick -> the boon names, else null. */
export function giantAncestryOptions(species: Pick<Open5eSpecies, 'traits'>): string[] | null {
  return species.traits.some((t) => t.name === 'Giant Ancestry') ? Object.keys(GIANT_BOONS) : null;
}

/** A species has a Draconic Ancestry pick -> the dragon-colour options, else null. */
export function draconicAncestryOptions(species: Pick<Open5eSpecies, 'traits'>): string[] | null {
  return species.traits.some((t) => t.name === 'Draconic Ancestry')
    ? Object.keys(DRACONIC_ANCESTORS)
    : null;
}

/** A species has a Gnomish Lineage pick -> the option names, else null. */
export function gnomishLineageOptions(species: Pick<Open5eSpecies, 'traits'>): string[] | null {
  const t = species.traits.find((x) => x.name === 'Gnomish Lineage');
  return t ? parseBoldParagraphOptions(t.desc).map((o) => o.name) : null;
}

/** Mechanical overlay for a species trait, keyed by the SRD trait name. */
interface TraitEffect {
  saveAdvantageVs?: string[];
  saveAdvantageAbilities?: Ability[];
  damageResistances?: string[];
}

const TRAIT_EFFECTS: Record<string, TraitEffect> = {
  'Fey Ancestry': { saveAdvantageVs: ['Charmed'] },
  Brave: { saveAdvantageVs: ['Frightened'] },
  'Dwarven Resilience': { saveAdvantageVs: ['Poisoned'], damageResistances: ['poison'] },
  'Gnomish Cunning': { saveAdvantageAbilities: ['int', 'wis', 'cha'] },
};

/** Trait names that carry an embedded "choose a skill proficiency" grant. */
const SKILL_CHOICE_TRAITS = new Set(['Keen Senses', 'Skillful']);

/** Options for an embedded skill-choice trait: the listed skills, or all 18 for "one of your choice". */
export function skillChoiceOptions(desc: string): string[] {
  const listed = /proficiency in (?:the )?([A-Za-z, ]+?) skill/i.exec(desc);
  if (listed) {
    const names = listed[1]
      .split(/,|\bor\b/i)
      .map((s) => s.trim())
      .filter(Boolean)
      .filter((s) => (SKILL_NAMES as readonly string[]).includes(s));
    if (names.length > 1) return names;
  }
  return [...SKILL_NAMES];
}

/** The trait whose desc holds a Lineage/Legacy table, if the species has one. */
export function lineageTrait(
  species: Pick<Open5eSpecies, 'traits'>,
): { name: string; desc: string } | undefined {
  return species.traits.find((t) => parseLineageTable(t.desc).length > 0);
}

function darkvisionRange(desc: string): number | undefined {
  const m = /Darkvision with a range of (\d+)/i.exec(desc);
  return m ? parseInt(m[1], 10) : undefined;
}

function pushCantrips(character: Character, slugs: string[]): void {
  const known = new Set(character.cantripsKnown ?? []);
  for (const s of slugs) known.add(s);
  character.cantripsKnown = [...known];
}

function addProficiency(character: Character, skill: string): void {
  if (!skill) return;
  character.proficiencies = character.proficiencies ?? [];
  if (!character.proficiencies.includes(skill)) character.proficiencies.push(skill);
}

/**
 * Rebuilds `character.traits` where `source === 'species'` and applies the wired mechanics.
 * `choice` supplies the lineage / embedded-skill sub-picks the wizard collected.
 */
export async function applySpeciesTraits(
  character: Character,
  choice: Pick<
    PartyMemberChoice,
    'species' | 'speciesLineage' | 'lineageSpellAbility' | 'speciesSkillChoice'
  >,
  srd: SrdFinders,
): Promise<void> {
  character.traits = character.traits.filter((t) => t.source !== 'species');

  const species = (await srd.findSpecies(choice.species)) as Open5eSpecies;

  for (const t of species.traits) {
    if (t.type === 'SIZE' || t.type === 'SPEED') continue; // structural, handled by the builder

    const trait: Trait = { name: t.name, source: 'species' };
    const fx = TRAIT_EFFECTS[t.name];
    if (fx) Object.assign(trait, fx);

    const dv = darkvisionRange(t.desc);
    if (t.name === 'Darkvision' && dv) trait.name = `Darkvision ${dv} ft.`;

    if (SKILL_CHOICE_TRAITS.has(t.name) && choice.speciesSkillChoice) {
      addProficiency(character, choice.speciesSkillChoice);
    }

    character.addTrait(trait);
  }

  // Lineage / Legacy level-1 pick.
  const lineage = lineageTrait(species);
  if (lineage && choice.speciesLineage) {
    const row = parseLineageTable(lineage.desc).find((r) => r.name === choice.speciesLineage);
    if (row) {
      const benefit = parseLineageLevel1Benefit(row.level1);
      const label = `${lineage.name}: ${row.name}`;
      const t: Trait = { name: label, source: 'species' };
      if (benefit.damageResistances) t.damageResistances = benefit.damageResistances;
      // Recorded for the level-3 / level-5 lineage spells, which use this ability.
      if (choice.lineageSpellAbility) t.spellcastingAbility = choice.lineageSpellAbility;
      character.addTrait(t);

      if (benefit.darkvision) {
        character.traits = character.traits.filter((x) => !x.name.startsWith('Darkvision'));
        character.addTrait({ name: `Darkvision ${benefit.darkvision} ft.`, source: 'species' });
      }
      if (benefit.speed) character.speed = benefit.speed;
      if (benefit.cantrips) pushCantrips(character, benefit.cantrips);
    }
  }

  // Dragonborn Draconic Ancestry: a dragon colour -> Resistance to its damage type + a Breath
  // Weapon charge pool (the damage type comes from this ancestry).
  if (draconicAncestryOptions(species) && choice.speciesLineage) {
    const type = DRACONIC_ANCESTORS[choice.speciesLineage];
    if (type) {
      character.addTrait({
        name: `Draconic Ancestry: ${choice.speciesLineage}`,
        source: 'species',
        damageResistances: [type],
      });
    }
  }
  if (species.traits.some((t) => t.name === 'Breath Weapon')) {
    character.addResource('Breath Weapon', character.proficiencyBonus, 'longRest');
  }

  // Gnome Gnomish Lineage: a lineage -> its level-1 cantrips + the chosen spellcasting ability.
  if (gnomishLineageOptions(species) && choice.speciesLineage) {
    const lin = GNOMISH_LINEAGES[choice.speciesLineage];
    if (lin) {
      pushCantrips(character, lin.cantrips);
      const t: Trait = {
        name: `Gnomish Lineage: ${choice.speciesLineage}`,
        source: 'species',
      };
      if (choice.lineageSpellAbility) t.spellcastingAbility = choice.lineageSpellAbility;
      character.addTrait(t);
    }
  }

  // Goliath Giant Ancestry: a rider boon fired on a hit, PB times per long rest.
  if (
    giantAncestryOptions(species) &&
    choice.speciesLineage &&
    GIANT_BOONS[choice.speciesLineage]
  ) {
    character.addTrait({ name: `Giant Ancestry: ${choice.speciesLineage}`, source: 'species' });
    character.addResource("Giant's Might", character.proficiencyBonus, 'longRest');
  }
}
