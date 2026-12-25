/**
 * Parses the parts of an SRD stat block that aren't plain attack rolls: save-based actions
 * (breath weapons, screams, slams), on-hit riders ("DC 11 STR save or be knocked prone"), and
 * the handful of traits the combat engine honours. Pure — no combat state.
 *
 * @module game/combat/monsterActions
 */

import type { SrdAction, SrdStatBlock } from '../../data/monsterSource';
import type { Template } from './grid';
import type { MonsterAbility } from './Monster';

/** Boards are ~95x70 ft, so an unclipped 90-ft dragon breath would leave nowhere to stand. */
const MAX_AREA_FT = 45;

/** Conditions the engine gives a mechanical effect. Anything else in the prose is ignored. */
const CONDITIONS = [
  'Paralyzed',
  'Stunned',
  'Frightened',
  'Poisoned',
  'Restrained',
  'Blinded',
  'Prone',
] as const;

const ABILITIES: Record<string, MonsterAbility> = {
  strength: 'str',
  dexterity: 'dex',
  constitution: 'con',
  intelligence: 'int',
  wisdom: 'wis',
  charisma: 'cha',
};

/** What a failed (or half-saved) throw does to one creature. */
export interface SaveEffect {
  ability: MonsterAbility;
  dc: number;
  dice?: string;
  damageType?: string;
  /** A successful save still takes half. */
  half: boolean;
  condition?: string;
}

/** A save-based action: an area template, or a single target when `template` is absent. */
export interface MonsterSpecial extends SaveEffect {
  name: string;
  /** `sphere` areas centre on the monster itself (a scream, a stomp); cones and lines are aimed. */
  template?: Template;
  rangeFeet: number;
  /** Lowest d6 that recharges it. Absent = `uses` per fight. */
  rechargeOn?: number;
  uses: number;
  /** Used alongside the monster's attacks instead of replacing them (Frightful Presence). */
  free: boolean;
}

export interface MonsterTraits {
  packTactics: boolean;
  magicResistance: boolean;
  /** HP regained each turn, unless it took fire or acid damage since its last one. */
  regeneration: number;
  legendaryResistances: number;
}

function conditionIn(text: string): string | undefined {
  return CONDITIONS.find((c) => new RegExp(`\\b${c}\\b`, 'i').test(text));
}

/** Read an area out of action prose; `undefined` when the text describes a single target. */
export function parseArea(desc: string): Template | undefined {
  const ft = '(?:-| )?f(?:oo|ee)?t\\.?';
  const cone = new RegExp(`(\\d+)${ft} cone`, 'i').exec(desc);
  if (cone) return { shape: 'cone', lengthFt: Math.min(MAX_AREA_FT, Number(cone[1])) };
  const line =
    new RegExp(`(\\d+)${ft} line`, 'i').exec(desc) ??
    /line[^.]{0,30}? that is (\d+)/i.exec(desc);
  if (line) return { shape: 'line', lengthFt: Math.min(MAX_AREA_FT, Number(line[1])), widthFt: 5 };
  if (!/each creature|creatures? of the|all creatures|any creature/i.test(desc)) return undefined;
  const burst =
    new RegExp(`(\\d+)${ft}[- ]radius`, 'i').exec(desc) ??
    /within (\d+) (?:feet|ft)/i.exec(desc);
  if (burst) return { shape: 'sphere', radiusFt: Math.min(MAX_AREA_FT, Number(burst[1])) };
  return undefined;
}

function toSpecial(
  name: string,
  desc: string,
  src: Pick<SrdAction, 'dc' | 'damage'>,
  usage: SrdAction['usage'],
  multiattack: string,
): MonsterSpecial | null {
  const ability = src.dc?.dc_type?.name?.toLowerCase() as MonsterAbility | undefined;
  const dc = src.dc?.dc_value;
  if (!ability || !dc) return null;
  // These hinge on a prior grapple or on possession, neither of which the engine models.
  if (/grappled by|possess/i.test(desc)) return null;
  const dice = src.damage?.[0]?.damage_dice;
  const condition = conditionIn(desc);
  if (!dice && !condition) return null;
  const range = /(?:within|range) (\d+)/i.exec(desc);
  const rechargeOn = usage?.type === 'recharge on roll' ? (usage.min_value ?? 6) : undefined;
  return {
    name,
    ability,
    dc,
    dice,
    damageType: src.damage?.[0]?.damage_type?.name?.toLowerCase(),
    // The data's own `success_type` contradicts the prose on several dragons; trust the prose.
    half: /half as much/i.test(desc),
    condition,
    template: parseArea(desc),
    rangeFeet: range ? Number(range[1]) : 30,
    rechargeOn,
    uses: usage?.times ?? 1,
    free: multiattack.toLowerCase().includes(name.toLowerCase()),
  };
}

/** Every save-based action on the block the engine can resolve. */
export function parseSpecials(block: SrdStatBlock): MonsterSpecial[] {
  const actions = block.actions ?? [];
  const multiattack = actions.find((a) => /multiattack/i.test(a.name))?.desc ?? '';
  const out: MonsterSpecial[] = [];
  for (const a of actions) {
    if (a.attack_bonus !== undefined) continue;
    const desc = a.desc ?? '';
    // Metallic dragons nest two breaths under one "Breath Weapons" action.
    const nested = (
      a as unknown as {
        options?: { from?: { options?: Array<Pick<SrdAction, 'name' | 'dc' | 'damage'>> } };
      }
    ).options?.from?.options;
    for (const src of nested ?? [a]) {
      const own = nested
        ? (desc.split('\n').find((l) => l.startsWith(`${src.name}.`)) ?? '')
        : desc;
      const s = toSpecial(src.name, own, src, a.usage, multiattack);
      if (s) out.push(s);
    }
  }
  return out;
}

/** The "must succeed on a DC N X saving throw or …" clause after a hit, if the engine can use it. */
export function parseRider(desc: string): SaveEffect | undefined {
  const m = /DC (\d+) (\w+) saving throw(.*)$/is.exec(desc);
  const ability = m && ABILITIES[m[2].toLowerCase()];
  if (!m || !ability) return undefined;
  const clause = m[3].split(/\.\s/)[0];
  const dmg = /\((\d+d\d+(?:\s*[+-]\s*\d+)?)\) (\w+) damage/i.exec(clause);
  const condition = conditionIn(clause);
  if (!dmg && !condition) return undefined;
  return {
    ability,
    dc: Number(m[1]),
    dice: dmg?.[1].replace(/\s+/g, ''),
    damageType: dmg?.[2].toLowerCase(),
    half: /half as much/i.test(clause),
    condition,
  };
}

/** Flat "plus 7 (2d6) fire damage" dice on a hit. */
export function parseExtraDamage(desc: string): Array<{ dice: string; type: string }> {
  const beforeSave = desc.split(/DC \d+/)[0];
  return [...beforeSave.matchAll(/plus \d+ \((\d+d\d+)\) (\w+) damage/gi)].map((m) => ({
    dice: m[1],
    type: m[2].toLowerCase(),
  }));
}

export function parseTraits(block: SrdStatBlock): MonsterTraits {
  const find = (re: RegExp) => (block.special_abilities ?? []).find((a) => re.test(a.name));
  const regen = /regains (\d+)/i.exec(find(/^regeneration/i)?.desc ?? '');
  const lr = find(/^legendary resistance/i);
  return {
    packTactics: !!find(/^pack tactics/i),
    magicResistance: !!find(/^magic resistance/i),
    regeneration: regen ? Number(regen[1]) : 0,
    legendaryResistances: lr ? (lr.usage?.times ?? Number(/(\d)\/day/i.exec(lr.name)?.[1] ?? 3)) : 0,
  };
}
