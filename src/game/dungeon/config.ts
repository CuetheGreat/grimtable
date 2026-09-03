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
  totalFloors: 15,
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
      ['puzzle', 3],
      ['god', 2],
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
      ['god', 3],
      ['forge', 3],
      ['bloodAltar', 2],
      ['quietRoom', 2],
      ['stash', 2],
      ['reliquary', 2],
      ['boundAlly', 2],
      ['mercCamp', 2],
      ['trappedCorridor', 3],
    ];
  }
  return [
    ['combat', 50],
    ['elite', 22],
    ['treasure', 12],
    ['puzzle', 10],
    ['event', 6],
    ['god', 4],
    ['forge', 4],
    ['shrine', 4],
    ['bloodAltar', 3],
    ['quietRoom', 2],
    ['reliquary', 3],
    ['mercCamp', 2],
    ['gauntlet', 3],
    ['trappedCorridor', 3],
    ['arenaEchoes', 2],
    ['collapsingCavern', 3],
  ];
}

/**
 * Target encounter difficulty for a room, keyed off the party's *level* rather than floor
 * progress (hybrid leveling lets the two drift). `combat` ramps easy -> medium -> hard; `elite`
 * is one band harder (and hits 'deadly' past `hardMaxLevel`); `boss` is always 'deadly'.
 */
export function floorDifficulty(
  partyLevel: number,
  kind: 'combat' | 'elite' | 'boss',
): 'easy' | 'medium' | 'hard' | 'deadly' {
  if (kind === 'boss') return 'deadly';
  const { easyMaxLevel, mediumMaxLevel, hardMaxLevel } = TUNING.DIFFICULTY_RAMP;
  const base: 'easy' | 'medium' | 'hard' =
    partyLevel <= easyMaxLevel ? 'easy' : partyLevel <= mediumMaxLevel ? 'medium' : 'hard';
  if (kind === 'elite') {
    if (partyLevel > hardMaxLevel) return 'deadly';
    return base === 'easy' ? 'medium' : 'hard';
  }
  return base;
}
