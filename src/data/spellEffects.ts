/**
 * Hand-authored mechanical overlay for the SRD spells the combat engine actually resolves. The
 * Open5e schema does not encode save-for-half-vs-negate, which condition a spell inflicts, or
 * heal-vs-damage — this table fills those gaps, keyed by spell slug. Anything not listed falls
 * back to the parser's structural guess (see spellParser.classifyKind), which for the utility
 * long tail is `narrative` (SRD text shown, no mechanics).
 *
 * Coverage is tracked in spellCoverage.md. Adding a combat spell = adding a row here.
 *
 * @module data/spellEffects
 */

import type { SpellEffectKind } from './spellParser';
import type { Template } from '../game/combat/grid';

export interface SpellOverlay {
  /** Force a specific effect kind, overriding the parser's guess. */
  kind?: SpellEffectKind;
  /** What a successful save does to a damage spell / condition spell. */
  onSave?: 'half' | 'negate' | 'none';
  /** 5e condition inflicted on a failed save (or on hit). */
  condition?: string;
  /** This spell restores hit points rather than dealing damage. */
  healing?: boolean;
  /** Area shape for multi-target resolution. */
  aoe?: 'band' | 'cluster' | 'single';
  /** Bespoke resolution hook for spells that don't fit the standard shapes. */
  special?: 'magic-missile';
  /** Explicit AoE template, when the SRD `shape_type`/`shape_size` pair is missing or ambiguous
   *  (e.g. a `line`'s `shape_size` is its *width*, not its length). Overrides `deriveTemplate`. */
  template?: Template;
}

/**
 * The spells an auto-preparing caster should reach for first, so the prepared-list cap in
 * `hydrateSpellcasting` never drops the fight-defining ones (a heal, a blast, a reliable nuke).
 * Mirrors the picks the `turnLoop` AI hard-codes.
 */
export const COMBAT_PRIORITY_SLUGS: ReadonlySet<string> = new Set([
  'healing-word',
  'cure-wounds',
  'mass-healing-word',
  'fireball',
  'shatter',
  'burning-hands',
  'lightning-bolt',
  'magic-missile',
  'guiding-bolt',
  'inflict-wounds',
  'chromatic-orb',
  'fire-bolt',
  'sacred-flame',
  'eldritch-blast',
  'toll-the-dead',
  'ray-of-frost',
]);

export const SPELL_OVERLAY: Record<string, SpellOverlay> = {
  // --- Damage cantrips ---
  'fire-bolt': { kind: 'attack-damage', onSave: 'none' },
  'ray-of-frost': { kind: 'attack-damage', onSave: 'none', condition: undefined },
  'eldritch-blast': { kind: 'attack-damage', onSave: 'none' },
  'chill-touch': { kind: 'attack-damage', onSave: 'none' },
  'shocking-grasp': { kind: 'attack-damage', onSave: 'none' },
  'poison-spray': { kind: 'save-damage', onSave: 'none' },
  'sacred-flame': { kind: 'save-damage', onSave: 'none' },
  'toll-the-dead': { kind: 'save-damage', onSave: 'none' },
  'acid-splash': { kind: 'save-damage', onSave: 'none', aoe: 'cluster' },
  'thorn-whip': { kind: 'attack-damage', onSave: 'none' },
  'vicious-mockery': { kind: 'save-damage', onSave: 'none' },
  'produce-flame': { kind: 'attack-damage', onSave: 'none' },

  // --- Save-for-half AoE damage --- The SRD `shape_type`/`shape_size` pair drives the grid
  //     template (see `deriveTemplate`): sphere / cube / cone / line all resolve to their real
  //     geometry. `aoe: 'band'` is only the last-resort fallback for a record with *no* shape,
  //     so it belongs on genuine spheres only; a `line` still needs an explicit length since
  //     its `shape_size` is the 5-ft width.
  fireball: { kind: 'save-damage', onSave: 'half', aoe: 'band' }, // 20-ft sphere
  'burning-hands': { kind: 'save-damage', onSave: 'half' }, // 15-ft cone (SRD shape)
  thunderwave: { kind: 'save-damage', onSave: 'half' }, // 15-ft cube (SRD shape)
  shatter: { kind: 'save-damage', onSave: 'half', aoe: 'band' }, // 10-ft sphere
  'lightning-bolt': {
    kind: 'save-damage',
    onSave: 'half',
    template: { shape: 'line', lengthFt: 100, widthFt: 5 },
  },
  'cone-of-cold': { kind: 'save-damage', onSave: 'half' }, // 60-ft cone (SRD shape)
  'ice-storm': { kind: 'save-damage', onSave: 'half', aoe: 'band' }, // no SRD shape → 20-ft sphere
  fear: { kind: 'save-condition', onSave: 'negate', condition: 'Frightened' }, // 30-ft cone
  'faerie-fire': { kind: 'save-condition', onSave: 'negate', condition: 'Faerie Fire' }, // 20-ft cube
  'hypnotic-pattern': { kind: 'save-condition', onSave: 'negate', condition: 'Incapacitated' }, // 30-ft cube

  // --- Single-target attack-roll damage ---
  'guiding-bolt': { kind: 'attack-damage', onSave: 'none' },
  'scorching-ray': { kind: 'attack-damage', onSave: 'none', special: undefined },
  'inflict-wounds': { kind: 'attack-damage', onSave: 'none' },
  'chromatic-orb': { kind: 'attack-damage', onSave: 'none' },
  'witch-bolt': { kind: 'attack-damage', onSave: 'none' },

  // --- Single-target save-or-suck ---
  'hold-person': { kind: 'save-condition', onSave: 'negate', condition: 'Paralyzed' },
  'hold-monster': { kind: 'save-condition', onSave: 'negate', condition: 'Paralyzed' },
  'tashas-hideous-laughter': { kind: 'save-condition', onSave: 'negate', condition: 'Incapacitated' },
  'command': { kind: 'save-condition', onSave: 'negate', condition: 'Incapacitated' },
  banishment: { kind: 'save-condition', onSave: 'negate', condition: 'Incapacitated' },
  'phantasmal-force': { kind: 'save-condition', onSave: 'negate', condition: 'Frightened' },
  'ray-of-enfeeblement': { kind: 'save-condition', onSave: 'negate', condition: 'Weakened' },
  slow: { kind: 'save-condition', onSave: 'negate', condition: 'Slowed', aoe: 'cluster' },
  sleep: { kind: 'save-condition', onSave: 'negate', condition: 'Unconscious', aoe: 'cluster' },
  'bane': { kind: 'save-condition', onSave: 'negate', condition: 'Baned', aoe: 'cluster' },

  // --- Auto-hit ---
  'magic-missile': { kind: 'auto-damage', onSave: 'none', special: 'magic-missile' },

  // --- Healing ---
  'cure-wounds': { kind: 'heal', healing: true },
  'healing-word': { kind: 'heal', healing: true },
  'mass-healing-word': { kind: 'heal', healing: true, aoe: 'cluster' },
  'mass-cure-wounds': { kind: 'heal', healing: true, aoe: 'cluster' },
  heal: { kind: 'heal', healing: true },
  'prayer-of-healing': { kind: 'heal', healing: true, aoe: 'cluster' },
  'healing-spirit': { kind: 'heal', healing: true },

  // --- Ally buffs (rider, no roll) ---
  bless: { kind: 'buff', onSave: 'none', condition: 'Blessed', aoe: 'cluster' },
  'shield-of-faith': { kind: 'buff', onSave: 'none', condition: 'Shielded' },
  'aid': { kind: 'buff', onSave: 'none', aoe: 'cluster' },
  heroism: { kind: 'buff', onSave: 'none', condition: 'Heroism' },
};
