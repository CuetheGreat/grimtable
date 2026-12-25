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
  /** Probability that a room gets a second exit when the next floor has one to offer (0..1). */
  convergenceRate: number;
  /** A rest room is forced onto this floor cadence (every N floors). */
  restEveryFloors: number;
}

export const DEFAULT_DUNGEON: DungeonConfig = {
  totalFloors: 15,
  branchingFactor: 3,
  convergenceRate: 0.6,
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
  // Act-gated room kinds (by design, mirroring how tuning was fitted against the sim):
  //   forge  — act 2+ (Emberstone economy hasn't ramped in act 1)
  //   shrine — act 3 only. Adding it earlier dilutes `rest` (full heal + resource recovery)
  //            with a weaker partial heal and measurably drops the naive-sim win rate; the
  //            late-game curse-lift / Favor top-up is where it earns its slot.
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
      ['combat', 66],
      ['elite', 13],
      ['treasure', 10],
      ['shop', 8],
      ['rest', 6],
      ['puzzle', 5],
      ['event', 4],
      ['god', 3],
      ['forge', 3],
      // §12 specials — deliberately rare (§12.7: ~6/run).
      ['bloodAltar', 1],
      ['quietRoom', 1],
      ['stash', 1],
      ['reliquary', 1],
      ['boundAlly', 1],
      ['mercCamp', 1],
      ['trappedCorridor', 2],
      ['cartographer', 1],
    ];
  }
  return [
    ['combat', 58],
    ['elite', 22],
    ['treasure', 12],
    ['puzzle', 10],
    ['event', 6],
    ['god', 4],
    ['forge', 4],
    ['shrine', 4],
    ['bloodAltar', 2],
    ['quietRoom', 1],
    ['reliquary', 2],
    ['mercCamp', 1],
    ['gauntlet', 2],
    ['trappedCorridor', 2],
    ['arenaEchoes', 1],
    ['collapsingCavern', 2],
    ['cartographer', 1],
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
