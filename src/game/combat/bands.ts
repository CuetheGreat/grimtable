/**
 * The abstract range-band positioning model. Instead of a grid, every combatant occupies one of
 * three bands relative to the fight's centre. Moving between adjacent bands costs your move;
 * melee attacks need attacker and target in the same band; a ranged attack made from the melee
 * band (with an enemy adjacent) is at disadvantage.
 *
 * @module game/combat/bands
 */

import type { Zone } from '../../engine/encounter';

export type Band = Zone; // 'melee' | 'near' | 'far'

export const BANDS: Band[] = ['melee', 'near', 'far'];

/** Number of band steps between two bands (0, 1, or 2). */
export function bandsBetween(a: Band, b: Band): number {
  return Math.abs(BANDS.indexOf(a) - BANDS.indexOf(b));
}

/** Whether a melee attack can reach from `attacker` to `target`. */
export function inMeleeReach(attacker: Band, target: Band): boolean {
  return attacker === 'melee' && target === 'melee';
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
