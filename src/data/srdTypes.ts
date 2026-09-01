/**
 * SRD 2024 record shapes for the data layer. Re-exports the engine's Open5e interfaces (which
 * characterBuilder consumes) and adds the spell and weapon shapes the loader/spell engine need.
 *
 * @module data/srdTypes
 */

export type {
  Open5eFeature,
  Open5eClass,
  Open5eSubclass,
  Open5eSpecies,
  Open5eBackground,
  Open5eArmor,
  Open5eFeat,
  SrdFinders,
} from '../engine/srdTypes';

/**
 * The Open5e 2024 spell schema. Flat and consistent across all 339 files — only the fields a
 * mechanical resolver can consume are typed here (see Phase 4's spellParser).
 */
export interface Srd2024Spell {
  key: string;
  name: string;
  desc: string;
  /** 0 = cantrip. */
  level: number;
  school: { name: string; key: string };
  classes: Array<{ name: string; key: string }>;
  /** Full ability name (e.g. "dexterity") or "" when the spell calls for no save. */
  saving_throw_ability: string;
  attack_roll: boolean;
  /** Dice string (e.g. "8d6") or "" / null when the spell deals no rolled damage. */
  damage_roll: string | null;
  damage_types: string[];
  concentration: boolean;
  ritual: boolean;
  duration: string;
  casting_time: string;
  /** Feet; 0 = touch/self. */
  range: number;
  range_text: string;
  target_type: string;
  target_count: number | null;
  shape_type: string | null;
  shape_size: number | null;
  higher_level: string;
  /** Structured upcast/scaling table. `type` is "slot_level_N" or "player_level_N". */
  casting_options: Array<{
    type: string;
    damage_roll: string | null;
    target_count: number | null;
  }>;
  verbal: boolean;
  somatic: boolean;
  material: boolean;
  material_specified: string;
}

export interface Srd2024Weapon {
  key: string;
  name: string;
  damage_dice: string;
  damage_type: string;
  properties: string[];
  range: number | null;
  long_range: number | null;
  is_simple: boolean;
  is_improvised: boolean;
}
