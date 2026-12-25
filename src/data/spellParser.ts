/**
 * Turns an Open5e 2024 spell record into a `SpellEffect` the combat resolver can act on. The
 * schema encodes targeting, save ability, attack-roll flag, base damage, and the per-slot-level
 * upcast table structurally — but NOT save-for-half-vs-negate, the inflicted condition, or
 * heal-vs-damage. Those come from the hand-authored overlay in spellEffects.ts. Anything the
 * parser can't classify becomes a `narrative` effect (SRD text, no mechanics).
 *
 * @module data/spellParser
 */

import type { Srd2024Spell } from './srdTypes';
import { abilityKeyFromName } from '../engine/srd2024parse';
import type { Ability } from '../engine/character';
import { SPELL_OVERLAY, type SpellOverlay } from './spellEffects';
import type { Template } from '../game/combat/grid';

export type SpellEffectKind =
  | 'attack-damage' // spell attack roll; on hit, damage
  | 'save-damage' // target saves; damage (half or none on success per overlay)
  | 'auto-damage' // no roll, always hits (e.g. Magic Missile)
  | 'save-condition' // target saves or suffers a condition (no damage)
  | 'heal' // restore hit points
  | 'buff' // ally-targeting rider (Bless, Shield of Faith, ...)
  | 'narrative'; // no mechanical effect modelled

export interface SpellEffect {
  slug: string;
  name: string;
  level: number;
  isCantrip: boolean;
  classes: string[];
  kind: SpellEffectKind;
  /** Range in feet; 0 = Touch / Self. Gates targeting by grid distance. */
  range: number;
  /** The raw range string ("Touch", "60 feet", "Self") for tooltips. */
  rangeText: string;
  /** Ability the target rolls, when the spell calls for a save. */
  saveAbility?: Ability;
  /** 'half' | 'negate' | 'none' — what a successful save does. From the overlay; defaults to 'half' for save-damage. */
  onSave: 'half' | 'negate' | 'none';
  /** Base damage/heal notation (e.g. "8d6"), or undefined. Magic Missile's odd "1d4 + 1" is normalised. */
  baseDice?: string;
  damageTypes: string[];
  concentration: boolean;
  /** Cast with a bonus action, leaving the action free (Healing Word, Shield of Faith). */
  bonusAction: boolean;
  /** Base number of creatures affected. */
  targetCount: number;
  /** Per-slot-level upcast: slotLevel -> { dice?, targetCount? }. Empty for a non-upcasting spell. */
  upcast: Record<number, { dice?: string; targetCount?: number }>;
  /** Per-character-level cantrip scaling: characterLevel -> dice. */
  cantripScaling: Record<number, string>;
  /** From the overlay. */
  condition?: string;
  aoe?: 'band' | 'cluster' | 'single';
  /** Grid AoE geometry (sphere / cube / cone / line). Present iff this is an area spell —
   *  `resolveSpell` expands it to squares and hits every creature inside. `undefined` = single/
   *  multi-target by id. */
  template?: Template;
  /** Overlay hook for spells that need bespoke handling (e.g. Magic Missile's N darts). */
  special?: SpellOverlay['special'];
  /** Raw SRD description, for `narrative` and for tooltips. */
  text: string;
}

const SLOT_RE = /^slot_level_(\d+)$/;
const PLAYER_RE = /^player_level_(\d+)$/;

/** Normalises "1d4 + 1" -> "1d4+1" and trims. */
function normaliseDice(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(/\s+/g, '');
  return /^\d*d\d+([+-]\d+)?$/.test(cleaned) ? cleaned : undefined;
}

export function parseSpell(spell: Srd2024Spell): SpellEffect {
  const overlay: SpellOverlay = SPELL_OVERLAY[slugOf(spell)] ?? {};
  const isCantrip = spell.level === 0;
  const saveAbility = spell.saving_throw_ability
    ? abilityKeyFromName(spell.saving_throw_ability)
    : undefined;
  const baseDice = normaliseDice(spell.damage_roll);

  const upcast: SpellEffect['upcast'] = {};
  const cantripScaling: SpellEffect['cantripScaling'] = {};
  for (const opt of spell.casting_options ?? []) {
    const slotMatch = SLOT_RE.exec(opt.type);
    const playerMatch = PLAYER_RE.exec(opt.type);
    if (slotMatch) {
      const lvl = parseInt(slotMatch[1], 10);
      upcast[lvl] = {
        dice: normaliseDice(opt.damage_roll),
        targetCount: opt.target_count ?? undefined,
      };
    } else if (playerMatch) {
      const dice = normaliseDice(opt.damage_roll);
      if (dice) cantripScaling[parseInt(playerMatch[1], 10)] = dice;
    }
  }

  const kind = classifyKind(spell, overlay, baseDice);
  const onSave: SpellEffect['onSave'] =
    overlay.onSave ?? (kind === 'save-damage' ? 'half' : kind === 'save-condition' ? 'negate' : 'none');

  return {
    slug: slugOf(spell),
    name: spell.name,
    level: spell.level,
    isCantrip,
    classes: (spell.classes ?? []).map((c) => c.name),
    kind,
    range: spell.range ?? 0,
    rangeText: spell.range_text ?? '',
    saveAbility,
    onSave,
    baseDice: overlay.healing || kind === 'heal' || kind === 'attack-damage' || kind === 'save-damage' || kind === 'auto-damage' ? baseDice : undefined,
    damageTypes: spell.damage_types ?? [],
    concentration: spell.concentration,
    bonusAction: spell.casting_time === 'bonus-action',
    targetCount: spell.target_count ?? 1,
    upcast,
    cantripScaling,
    condition: overlay.condition,
    aoe: overlay.aoe ?? (spell.shape_type ? 'band' : 'single'),
    template: deriveTemplate(spell, overlay, kind),
    special: overlay.special,
    text: spell.desc,
  };
}

/**
 * The grid AoE template for an *offensive* spell, or `undefined`. Prefers an explicit
 * `overlay.template`, then the SRD `shape_type` + `shape_size` pair, then a fallback from the
 * coarse `aoe` flag (`cluster` → 10-ft radius, `band` → 20-ft radius) so a save-for-half blast
 * whose SRD record lacks a shape still lands as an area, not a single target. Heals and buffs
 * keep the target-by-id path even when their `aoe` is `cluster` (Mass Healing Word, Bless).
 */
export function deriveTemplate(
  spell: Srd2024Spell,
  overlay: SpellOverlay,
  kind: SpellEffectKind,
): Template | undefined {
  if (kind === 'heal' || kind === 'buff' || kind === 'narrative') return undefined;
  if (overlay.template) return overlay.template;
  const size = spell.shape_size ?? 0;
  switch (spell.shape_type) {
    case 'sphere':
    case 'cylinder':
    case 'emanation':
      return { shape: 'sphere', radiusFt: size || 20 };
    case 'cube':
      return { shape: 'cube', sizeFt: size || 15 };
    case 'cone':
      return { shape: 'cone', lengthFt: size || 15 };
    case 'line':
      // shape_size is the width; length is unstructured — default to 60 ft.
      return { shape: 'line', lengthFt: 60, widthFt: size || 5 };
  }
  const aoe = overlay.aoe;
  if (aoe === 'band') return { shape: 'sphere', radiusFt: 20 };
  if (aoe === 'cluster') return { shape: 'sphere', radiusFt: 10 };
  return undefined;
}

function slugOf(spell: Srd2024Spell): string {
  return spell.key.replace(/^srd-2024_/, '').replace(/_/g, '-');
}

function classifyKind(
  spell: Srd2024Spell,
  overlay: SpellOverlay,
  baseDice: string | undefined,
): SpellEffectKind {
  if (overlay.kind) return overlay.kind;
  if (overlay.healing) return 'heal';
  if (overlay.special) return 'auto-damage';
  const hasDamage = !!baseDice && (spell.damage_types?.length ?? 0) > 0;
  if (spell.attack_roll && hasDamage) return 'attack-damage';
  if (spell.saving_throw_ability && hasDamage) return 'save-damage';
  if (spell.saving_throw_ability && !hasDamage) return 'save-condition';
  // Healing spells: dice present, no damage types, Abjuration/known healing word in the desc.
  if (baseDice && (spell.damage_types?.length ?? 0) === 0 && /regain(s)? (a number of )?hit points/i.test(spell.desc)) {
    return 'heal';
  }
  return 'narrative';
}

/** The damage/heal notation for a spell cast at `slotLevel` by a character of `characterLevel`. */
export function diceForCast(
  effect: SpellEffect,
  slotLevel: number,
  characterLevel: number,
): string | undefined {
  if (effect.isCantrip) {
    let dice = effect.baseDice;
    let best = 0;
    for (const [lvlStr, d] of Object.entries(effect.cantripScaling)) {
      const lvl = Number(lvlStr);
      if (characterLevel >= lvl && lvl > best) {
        best = lvl;
        dice = d;
      }
    }
    return dice;
  }
  // Leveled: take the exact upcast row for slotLevel, else the highest row <= slotLevel, else base.
  if (effect.upcast[slotLevel]?.dice) return effect.upcast[slotLevel].dice;
  let best = effect.level;
  let dice = effect.baseDice;
  for (const [lvlStr, row] of Object.entries(effect.upcast)) {
    const lvl = Number(lvlStr);
    if (lvl <= slotLevel && lvl > best && row.dice) {
      best = lvl;
      dice = row.dice;
    }
  }
  return dice;
}

/** The number of creatures affected when a spell is cast at `slotLevel`. */
export function targetCountForCast(effect: SpellEffect, slotLevel: number): number {
  if (effect.upcast[slotLevel]?.targetCount) return effect.upcast[slotLevel].targetCount!;
  let best = effect.level;
  let count = effect.targetCount;
  for (const [lvlStr, row] of Object.entries(effect.upcast)) {
    const lvl = Number(lvlStr);
    if (lvl <= slotLevel && lvl > best && row.targetCount) {
      best = lvl;
      count = row.targetCount;
    }
  }
  return count;
}
