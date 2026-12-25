/**
 * Pure parsers and constants for the Open5e-sourced 2024 SRD data. Split out of
 * dnd_mcp/src/srd2024.ts (and one helper from src/srd.ts) so they carry no `fs`/`path` imports
 * and can be used in the browser and in tests without the file loader. The async data loader
 * lives in src/data/srdSource.ts.
 */

import type { Ability } from './character';

const ABILITY_NAME_TO_KEY: Record<string, Ability> = {
  strength: 'str',
  dexterity: 'dex',
  constitution: 'con',
  intelligence: 'int',
  wisdom: 'wis',
  charisma: 'cha',
};

/** Maps a full ability name (e.g. "Strength") to its Ability key. */
export function abilityKeyFromName(name: string): Ability {
  const key = ABILITY_NAME_TO_KEY[name.trim().toLowerCase()];
  if (!key) {
    throw new Error(`Unknown ability name: "${name}"`);
  }
  return key;
}

/** All six Ability keys, in the SRD's canonical order. */
export const ABILITY_KEYS: Ability[] = ['str', 'dex', 'con', 'int', 'wis', 'cha'];

export interface FeatAbilityIncrease {
  abilities: Ability[];
  requiresSavingThrowGap: boolean;
}

const FEAT_ABILITY_INCREASE_RE = /Increase your ([A-Za-z, ]+?) score by 1, to a maximum of 20/i;
const FEAT_SAVING_THROW_GAP_RE = /lack saving throw proficiency/i;

/** Detects a 2024 half-feat's built-in ability score increase from its `benefits` prose. */
export function parseFeatAbilityIncrease(benefits: { desc: string }[]): FeatAbilityIncrease | null {
  for (const benefit of benefits) {
    if (FEAT_SAVING_THROW_GAP_RE.test(benefit.desc)) {
      return { abilities: [], requiresSavingThrowGap: true };
    }
    const match = FEAT_ABILITY_INCREASE_RE.exec(benefit.desc);
    if (match) {
      const names = match[1]
        .replace(/,?\s+or\s+/g, ',')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      return { abilities: names.map(abilityKeyFromName), requiresSavingThrowGap: false };
    }
  }
  return null;
}

/** Extracts the leading integer from a species' Speed trait desc, e.g. "30 feet" -> 30. */
export function parseSpeedFeet(desc: string): number {
  const match = /^(\d+)\s*feet/.exec(desc.trim());
  if (!match) {
    throw new Error(`Could not parse speed from: "${desc}"`);
  }
  return parseInt(match[1], 10);
}

/** Extracts a species' size category from its Size trait desc; undefined for a choose-at-creation shape. */
export function parseSizeCategory(desc: string): string | undefined {
  if (/chosen when you select this species/i.test(desc)) {
    return undefined;
  }
  const match = /^([A-Za-z]+)/.exec(desc.trim());
  if (!match) {
    throw new Error(`Could not parse size category from: "${desc}"`);
  }
  return match[1];
}

/** Finds a species' HP-increasing trait (e.g. Dwarf's Dwarven Toughness), if it has one. */
export function findSpeciesHPTrait(
  traits: Array<{ name: string; desc: string }>,
): { name: string; desc: string } | undefined {
  return traits.find((t) => /Hit Point maximum increases by/i.test(t.desc));
}

/** Parses an HP-increasing trait's desc into a creation-time bonus and a per-level bonus. */
export function parseHPIncreaseTrait(desc: string): { atCreation: number; perLevel: number } {
  const match =
    /Hit Point maximum increases by (\d+)(?:.*?increases by (\d+) again whenever you gain a level)?/is.exec(
      desc,
    );
  if (!match) {
    throw new Error(`Could not parse HP increase from: "${desc}"`);
  }
  return { atCreation: parseInt(match[1], 10), perLevel: match[2] ? parseInt(match[2], 10) : 0 };
}

/** Splits an equipment option's comma-joined text into individual item strings. */
export function splitEquipmentItems(text: string): string[] {
  return text
    .replace(/\bAr (?=mor|rows|cane)/g, 'Ar') // the SRD text has stray spaces: "Leather Ar mor"
    .split(/,\s*(?:and\s+)?/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Pulls the gold-piece amount out of an equipment item list. SRD equipment options end in a
 * coin entry -- a bare "155 GP" (the all-cash option) or a "Pouch with 4 GP". Returns the item
 * list with every such entry removed, plus the summed gold.
 */
export function extractStartingGold(items: string[]): { items: string[]; gold: number } {
  let gold = 0;
  const kept: string[] = [];
  for (const item of items) {
    const m = /(\d+)\s*GP\b/i.exec(item);
    // Treat an entry as coins only when GP is essentially the whole of it (optionally
    // "Pouch with N GP" / "a Pouch containing N GP"), not "Healer's Kit ... 5 GP value".
    if (m && /^(?:(?:a\s+)?pouch\s+(?:with|containing|of)\s+)?\d+\s*GP\.?$/i.test(item.trim())) {
      gold += parseInt(m[1], 10);
    } else {
      kept.push(item);
    }
  }
  return { items: kept, gold };
}

/** Parses a class's hit_dice field (e.g. "D10") into its numeric die size (10). */
export function parseHitDieSize(hitDice: string): number {
  const match = /^D(\d+)$/i.exec(hitDice.trim());
  if (!match) {
    throw new Error(`Could not parse hit die size from: "${hitDice}"`);
  }
  return parseInt(match[1], 10);
}

/** Parses a class's CORE_TRAITS_TABLE markdown into a row-label -> row-text map. */
export function parseCoreTraitsTable(desc: string): Record<string, string> {
  const table: Record<string, string> = {};
  for (const line of desc.split('\n')) {
    const match = /^\|([^|]*)\|([^|]*)\|$/.exec(line.trim());
    if (!match) {
      continue;
    }
    const [, label, value] = match;
    if (!label.trim() || label.trim() === '---') {
      continue;
    }
    table[label.trim()] = value.trim();
  }
  return table;
}

export interface LineageOption {
  name: string;
  level1: string;
  level3: string;
  level5: string;
}

/**
 * Parses a species "…Lineage" / "…Legacy" trait's markdown table (columns
 * Lineage/Legacy | Level 1 | Level 3 | Level 5) into its rows. Returns [] if the desc carries no
 * such four-column table. Generalises the Elf (Elven Lineages) and Tiefling (Fiendish Legacies)
 * choices behind one code path.
 */
export function parseLineageTable(desc: string): LineageOption[] {
  const rows: LineageOption[] = [];
  for (const raw of desc.split('\n')) {
    const cells = raw
      .trim()
      .split('|')
      .map((c) => c.trim());
    // A markdown row `|a|b|c|d|` splits to ['', a, b, c, d, ''] -> exactly 6 parts.
    if (cells.length !== 6 || cells[0] !== '' || cells[5] !== '') continue;
    const [, col1, l1, l3, l5] = cells;
    if (!col1 || /^-+$/.test(col1)) continue;
    if (/^(lineage|legacy)$/i.test(col1)) continue; // header row
    rows.push({ name: col1, level1: l1, level3: l3, level5: l5 });
  }
  return rows;
}

export interface LineageLevel1Benefit {
  darkvision?: number;
  speed?: number;
  damageResistances?: string[];
  cantrips?: string[];
}

/** Extracts the mechanical level-1 grant from a lineage row's "Level 1" cell text. */
export function parseLineageLevel1Benefit(cell: string): LineageLevel1Benefit {
  const out: LineageLevel1Benefit = {};
  const dv = /Darkvision (?:increases to|with a range of) (\d+)/i.exec(cell);
  if (dv) out.darkvision = parseInt(dv[1], 10);
  const sp = /Speed increases to (\d+)/i.exec(cell);
  if (sp) out.speed = parseInt(sp[1], 10);
  const res = /Resistance to (\w+) damage/i.exec(cell);
  if (res) out.damageResistances = [res[1].toLowerCase()];
  const cantrips: string[] = [];
  const re = /know(?:s)? the ([A-Za-z][A-Za-z' ]+?) cantrip/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(cell))) {
    cantrips.push(m[1].trim().toLowerCase().replace(/[' ]+/g, '-'));
  }
  if (cantrips.length) out.cantrips = cantrips;
  return out;
}

/**
 * Splits a trait body written as bold-labelled paragraphs -- `**Forest Gnome.** …` /
 * `**Rock Gnome.** …` -- into `{ name, desc }` entries. Used for Gnomish Lineage, which unlike
 * Elf/Tiefling has no markdown table.
 */
export function parseBoldParagraphOptions(desc: string): Array<{ name: string; desc: string }> {
  const out: Array<{ name: string; desc: string }> = [];
  const re = /\*\*([^.*]+)\.\*\*\s*([\s\S]*?)(?=\n\s*\*\*[^.*]+\.\*\*|$)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(desc))) {
    out.push({ name: m[1].trim(), desc: m[2].trim() });
  }
  return out;
}

/** The 18 canonical 5e skill names. */
export const SKILL_NAMES = [
  'Acrobatics',
  'Animal Handling',
  'Arcana',
  'Athletics',
  'Deception',
  'History',
  'Insight',
  'Intimidation',
  'Investigation',
  'Medicine',
  'Nature',
  'Perception',
  'Performance',
  'Persuasion',
  'Religion',
  'Sleight of Hand',
  'Stealth',
  'Survival',
] as const;

function normalizeSkillKey(name: string): string {
  return name.replace(/\s+/g, '').toLowerCase();
}

const SKILL_BY_NORMALIZED_KEY: Record<string, string> = Object.fromEntries(
  SKILL_NAMES.map((name) => [normalizeSkillKey(name), name]),
);

/** Parses a "Skill Proficiencies" choice into a count plus the eligible skill names. */
export function parseSkillChoice(desc: string): { count: number; options: string[] } {
  const match = /^Choose\s+(any\s+)?(\d+)\s*:?\s*(.*)$/i.exec(desc.trim());
  if (!match) {
    throw new Error(`Could not parse skill choice from: "${desc}"`);
  }
  const [, isAny, countStr, rest] = match;
  const count = parseInt(countStr, 10);
  if (isAny) {
    return { count, options: [...SKILL_NAMES] };
  }
  const candidates = rest
    .replace(/\bor\b/gi, ',')
    .split(',')
    .map((c) => c.trim().replace(/\.+$/, ''))
    .filter(Boolean);
  const options = candidates.map((candidate) => {
    const resolved = SKILL_BY_NORMALIZED_KEY[normalizeSkillKey(candidate)];
    if (!resolved) {
      throw new Error(`Unknown skill in choice text: "${candidate}"`);
    }
    return resolved;
  });
  return { count, options };
}

/** Parses a lettered equipment choice into a letter -> resolved-text map. */
export function parseEquipmentChoice(desc: string): Record<string, string> {
  const cleaned = desc.replace(/\*/g, '');
  const prefixMatch = /^\s*Choose\s+[A-Z](?:,\s*[A-Z])*(?:,?\s*or\s*[A-Z])?\s*:\s*/i.exec(cleaned);
  if (!prefixMatch) {
    throw new Error(`Could not parse equipment choice from: "${desc}"`);
  }
  const rest = cleaned.slice(prefixMatch[0].length);
  const options: Record<string, string> = {};
  const optionRe = /\(([A-Z])\)\s*(.*?)(?=;\s*(?:or\s+)?\([A-Z]\)|$)/g;
  let match: RegExpExecArray | null;
  while ((match = optionRe.exec(rest)) !== null) {
    const [, letter, text] = match;
    options[letter] = text.trim().replace(/;\s*$/, '').trim();
  }
  if (Object.keys(options).length === 0) {
    throw new Error(`No equipment options found in: "${desc}"`);
  }
  return options;
}

/** Parses a class's "Unarmored Defense" feature desc into the ability keys added on top of the base 10. */
export function parseUnarmoredDefenseAbilities(desc: string): Ability[] {
  const match = /10 plus your (.+?) modifiers?/i.exec(desc);
  if (!match) {
    throw new Error(`Could not parse Unarmored Defense abilities from: "${desc}"`);
  }
  return match[1]
    .split(/,|\band\b/i)
    .map((s) => s.trim())
    .filter(Boolean)
    .map(abilityKeyFromName);
}

export interface ParsedArmorClass {
  base: number;
  dexBonus: boolean;
  maxBonus?: number;
}

/** Parses a 2024 SRD armor's ac_display field: "18", "11 + Dex modifier", "14 + Dex modifier (max 2)". */
export function parseArmorClassDisplay(acDisplay: string): ParsedArmorClass {
  const match = /^(\d+)(?:\s*\+\s*Dex modifier(?:\s*\(max\s*(\d+)\))?)?$/.exec(acDisplay.trim());
  if (!match) {
    throw new Error(`Could not parse armor class from: "${acDisplay}"`);
  }
  const [, baseStr, maxBonusStr] = match;
  const base = parseInt(baseStr, 10);
  const dexBonus = acDisplay.includes('Dex modifier');
  return maxBonusStr ? { base, dexBonus, maxBonus: parseInt(maxBonusStr, 10) } : { base, dexBonus };
}

const CP_PER_UNIT: Record<string, number> = { cp: 1, sp: 10, ep: 50, gp: 100, pp: 1000 };

/** Converts a cached 2014-shaped equipment entry's `cost` to a flat gp amount. Throws if it has no cost or an unknown unit. */
export function equipmentCostInGold(equipment: unknown): number {
  const cost = (equipment as { cost?: { quantity: number; unit: string } }).cost;
  if (!cost) {
    throw new Error('Equipment entry has no cost field');
  }
  const centicopperPerUnit = CP_PER_UNIT[cost.unit];
  if (centicopperPerUnit === undefined) {
    throw new Error(`Unrecognized currency unit "${cost.unit}"`);
  }
  return (cost.quantity * centicopperPerUnit) / 100;
}
