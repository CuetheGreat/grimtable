/**
 * Combat-board archetypes: hand-authored structural layouts (open cavern, pillared hall,
 * chokepoint corridor, chasm split) that stamp walls / difficult terrain / half-cover into a
 * {@link Battlefield}, plus the encounter-feature derivation the selector keys off. The registry
 * is filled in by a later unit; this module establishes the abstraction and feature derivation.
 *
 * @module game/combat/battlefieldArchetypes
 */

import type { Coord } from './grid';
import type { Battlefield, BattlefieldKind } from './battlefield';
import type { Monster } from './Monster';
import type { Seed } from '../rng/seed';
import { TUNING } from '../config/tuning';

/**
 * The run act (1 | 2 | 3), derived from party level rather than floor. `makeBattlefield` is handed
 * party level, and hybrid leveling drifts floor and level apart — so this deliberately does NOT
 * reuse the floor-based `actOf()` in `game/rooms/events.ts`. Bands come from the existing
 * `TUNING.DIFFICULTY_RAMP` level thresholds (4 / 9).
 */
export function actFromPartyLevel(partyLevel: number): 1 | 2 | 3 {
  if (partyLevel <= TUNING.DIFFICULTY_RAMP.easyMaxLevel) return 1;
  if (partyLevel <= TUNING.DIFFICULTY_RAMP.mediumMaxLevel) return 2;
  return 3;
}

/** What the archetype selector and the hazard overlay read to shape a board to the fight. */
export interface EncounterFeatures {
  roomKind: BattlefieldKind;
  monsterCount: number;
  /** Largest single-creature footprint (1 = Medium, 2 = Large, 3 = Huge, 4 = Gargantuan). */
  maxFootprint: number;
  /** Fraction of monsters with at least one ranged attack profile, 0..1. */
  rangedFraction: number;
  act: 1 | 2 | 3;
}

export interface Archetype {
  id: string;
  /** Stamp walls / difficult terrain / half-cover into `bf` (a blank board). Deterministic in `rng`. */
  stamp(bf: Battlefield, rng: Seed, features: EncounterFeatures): void;
  /** The squares `assignStartPositions` fills per side for this layout. */
  startBands(bf: Battlefield): { party: Coord[]; monsters: Coord[] };
}

/** Registered structural archetypes, keyed by id. Filled in by the archetype unit. */
export const ARCHETYPES: Record<string, Archetype> = {};

/** Derive the features the generator keys off, from the drawn monster set and the party's level. */
export function deriveFeatures(
  monsters: Monster[],
  partyLevel: number,
  roomKind: BattlefieldKind,
): EncounterFeatures {
  const monsterCount = monsters.length;
  const maxFootprint = monsters.reduce((m, mon) => Math.max(m, mon.footprint), 1);
  const ranged = monsters.filter((mon) => mon.attackProfiles().some((p) => p.ranged)).length;
  return {
    roomKind,
    monsterCount,
    maxFootprint,
    rangedFraction: monsterCount > 0 ? ranged / monsterCount : 0,
    act: actFromPartyLevel(partyLevel),
  };
}
