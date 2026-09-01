/**
 * Tunable dungeon-shape parameters, lifted out of the generator algorithm (ported from
 * dungeon-roguelike/src/integration/dungeonGenerator.ts) so the numbers can move without
 * touching the graph code.
 *
 * @module game/dungeon/config
 */

import type { RoomKind } from './types';
import { TUNING } from '../config/tuning';

export interface DungeonConfig {
  totalFloors: number;
  /** Max rooms per floor. */
  branchingFactor: number;
  /** Probability of an extra cross-connection between same-width floors (0..1). */
  convergenceRate: number;
  /** A rest room is forced onto this floor cadence (every N floors). */
  restEveryFloors: number;
}

export const DEFAULT_DUNGEON: DungeonConfig = {
  totalFloors: 20,
  branchingFactor: 3,
  convergenceRate: 0.3,
  restEveryFloors: 5,
};

/** A short vertical-slice dungeon for the playable demo. */
export const SLICE_DUNGEON: DungeonConfig = {
  totalFloors: 4,
  branchingFactor: 2,
  convergenceRate: 0.4,
  restEveryFloors: 2,
};

/** Weighted room-type distribution for a floor at `progress` (floor / totalFloors, 0..1). */
export function roomTypeWeights(progress: number): Array<[RoomKind, number]> {
  if (progress < 0.3) {
    return [
      ['combat', 68],
      ['treasure', 14],
      ['rest', 8],
      ['event', 6],
      ['shop', 4],
    ];
  }
  if (progress < 0.7) {
    return [
      ['combat', 55],
      ['elite', 12],
      ['treasure', 10],
      ['shop', 8],
      ['rest', 6],
      ['puzzle', 5],
      ['event', 4],
    ];
  }
  return [
    ['combat', 46],
    ['elite', 22],
    ['treasure', 12],
    ['puzzle', 10],
    ['event', 6],
    ['shrine', 4],
  ];
}

/** Target encounter difficulty for a combat room on a given floor (easy -> hard across the run; only the boss and a late elite hit 'deadly'). */
export function floorDifficulty(
  floor: number,
  totalFloors: number,
  kind: 'combat' | 'elite' | 'boss',
): 'easy' | 'medium' | 'hard' | 'deadly' {
  if (kind === 'boss') return 'deadly';
  const { easyUntil, mediumUntil, hardUntil } = TUNING.DIFFICULTY_RAMP;
  const progress = floor / totalFloors;
  const base: 'easy' | 'medium' | 'hard' =
    progress < easyUntil ? 'easy' : progress < mediumUntil ? 'medium' : 'hard';
  if (kind === 'elite') {
    if (progress >= hardUntil) return 'deadly';
    return base === 'easy' ? 'medium' : 'hard';
  }
  return base;
}
