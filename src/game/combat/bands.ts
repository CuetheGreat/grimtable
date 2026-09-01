/**
 * The abstract range-band positioning model. Instead of a grid, every combatant occupies one of
 * four bands relative to the fight's centre (`melee` / `near` / `far` / `distant`). Moving between
 * adjacent bands costs your move; melee attacks need attacker and target in the same band; a
 * ranged attack made from the melee band (with an enemy adjacent) is at disadvantage. Reach in
 * feet maps onto band steps via {@link feetToBandSteps} — roughly one 30-ft step per band.
 *
 * @module game/combat/bands
 */

import type { Zone } from '../../engine/encounter';

export type Band = Zone; // 'melee' | 'near' | 'far' | 'distant'

export const BANDS: Band[] = ['melee', 'near', 'far', 'distant'];

/** Number of band steps between two bands (0..3). */
export function bandsBetween(a: Band, b: Band): number {
  return Math.abs(BANDS.indexOf(a) - BANDS.indexOf(b));
}

/** Whether a melee attack can reach from `attacker` to `target`. */
export function inMeleeReach(attacker: Band, target: Band): boolean {
  return attacker === 'melee' && target === 'melee';
}

/**
 * Band steps a reach/range in feet can cross. `<= 5 ft` (Touch / Self / melee reach) stays in the
 * same band; otherwise one band per ~30 ft, capped at the width of the track. The 30-ft step is
 * the roguelike's convention (see {@link bandMoveBudget}), not an SRD rule.
 */
export function feetToBandSteps(feet: number): number {
  if (feet <= 5) return 0;
  return Math.min(BANDS.length - 1, Math.round(feet / 30));
}

/** Whether something with `rangeFeet` of reach can act from band `from` onto band `to`. */
export function reaches(from: Band, to: Band, rangeFeet: number): boolean {
  return bandsBetween(from, to) <= feetToBandSteps(rangeFeet);
}

/**
 * The band one step toward (or away from) the melee. `direction: 'in'` closes distance,
 * `'out'` opens it. Returns the same band when already at the end of the track.
 */
export function stepBand(from: Band, direction: 'in' | 'out'): Band {
  const i = BANDS.indexOf(from);
  const next = direction === 'in' ? i - 1 : i + 1;
  return BANDS[Math.max(0, Math.min(BANDS.length - 1, next))];
}

/**
 * Band steps a combatant can cover this turn given its speed. 30 ft covers one band step; a
 * Dash doubles it. (One step per 30 ft is the roguelike's convention, not an SRD rule.)
 */
export function bandMoveBudget(speed: number, opts?: { dashed?: boolean }): number {
  const base = Math.max(1, Math.floor(speed / 30));
  return opts?.dashed ? base * 2 : base;
}
