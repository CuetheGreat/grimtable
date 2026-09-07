/**
 * The combat board: a fixed grid of 5-ft squares with per-square layers for walls (block movement
 * and line of sight), difficult terrain (double move cost), low cover (an AC bonus but no block),
 * and optional elevation. Zones are square sets with a gameplay tag — auras, hazards, spell areas —
 * whose per-turn hooks land in a later phase. Everything is a flat `y * width + x` array so the
 * board serialises cheaply into the combat-view DTO.
 *
 * @module game/combat/battlefield
 */

import { Seed } from '../rng/seed';
import type { Coord } from './grid';
import type { Monster } from './Monster';
import type { HazardKind, HazardZone } from './hazards';
import {
  ARCHETYPES,
  RANGED_BELT_THRESHOLD,
  applyHazardOverlay,
  applyRangedBelt,
  deriveFeatures,
  selectArchetype,
  stampConnected,
} from './battlefieldArchetypes';
import { TUNING } from '../config/tuning';

export type TerrainKind = 'open' | 'difficult';

export interface Zone {
  id: string;
  kind: 'aura' | 'hazard' | 'difficult' | 'spell';
  squares: Coord[];
  /** Combatant id that owns / sustains the zone (concentration, an aura source). */
  ownerId?: string;
}

export interface Battlefield {
  width: number;
  height: number;
  /** Blocks movement and line of sight; grants total cover. */
  wall: boolean[];
  /** `difficult` squares cost 10 ft to enter instead of 5. */
  terrain: TerrainKind[];
  /** A low obstacle in the square: +2 AC to a creature behind it, but no block to move or sight. */
  halfCover: boolean[];
  /** Signed height in 5-ft steps; unused until the elevation phase. */
  elevation?: Int8Array;
  zones: Zone[];
  /**
   * Ordered deployment squares per side, set by an archetype when `makeBattlefield` picks one.
   * `assignStartPositions` fills from the front of each list. Absent on a `blankBattlefield()`,
   * where placement falls back to the column bands.
   */
  startBands?: { party: Coord[]; monsters: Coord[] };
  /**
   * Environmental hazard regions laid by the overlay pass. Each carries the act it was cut for so
   * the turn-loop resolver needs no party-level lookup. Absent when the overlay is disabled or
   * placed nothing.
   */
  hazards?: HazardZone[];
}

export const BOARD_WIDTH = 20;
export const BOARD_HEIGHT = 14;

export type BattlefieldKind = 'combat' | 'elite' | 'boss';

const idx = (bf: { width: number }, c: Coord): number => c.y * bf.width + c.x;

/** Read helpers — all bounds-safe (out-of-bounds reads as a wall / open / no cover). */
export function isWallAt(bf: Battlefield, c: Coord): boolean {
  if (c.x < 0 || c.y < 0 || c.x >= bf.width || c.y >= bf.height) return true;
  return bf.wall[idx(bf, c)] === true;
}

export function terrainAt(bf: Battlefield, c: Coord): TerrainKind {
  if (c.x < 0 || c.y < 0 || c.x >= bf.width || c.y >= bf.height) return 'open';
  return bf.terrain[idx(bf, c)] ?? 'open';
}

export function entryCostFt(bf: Battlefield, c: Coord): number {
  return terrainAt(bf, c) === 'difficult' ? 10 : 5;
}

export function halfCoverAt(bf: Battlefield, c: Coord): boolean {
  if (c.x < 0 || c.y < 0 || c.x >= bf.width || c.y >= bf.height) return false;
  return bf.halfCover[idx(bf, c)] === true;
}

/** The obstacle class of a square for {@link coverBetween}: walls are `full`, low cover is `half`. */
export function obstacleAt(bf: Battlefield, c: Coord): 'none' | 'half' | 'full' {
  if (isWallAt(bf, c)) return 'full';
  if (halfCoverAt(bf, c)) return 'half';
  return 'none';
}

export function zonesAt(bf: Battlefield, c: Coord): Zone[] {
  return bf.zones.filter((z) => z.squares.some((s) => s.x === c.x && s.y === c.y));
}

/** An empty open board of the given size. */
export function blankBattlefield(width = BOARD_WIDTH, height = BOARD_HEIGHT): Battlefield {
  const n = width * height;
  return {
    width,
    height,
    wall: new Array(n).fill(false),
    terrain: new Array(n).fill('open'),
    halfCover: new Array(n).fill(false),
    zones: [],
  };
}

/**
 * Options that shape a generated board to the fight. All optional and threaded in by later units —
 * `makeBattlefield` currently only accepts the shape so callers can be updated once.
 */
export interface MakeBattlefieldOpts {
  /** The drawn monster set — lets the generator pick an archetype suited to the pack. */
  monsters?: Monster[];
  /** Party level, for act-scaled hazard damage / save DCs. */
  partyLevel?: number;
  /** Hazard-overlay toggle; when unset the generator falls back to the tuning flag. */
  hazards?: boolean;
  /** Hazard kinds the encounter/pack asks for, on top of the archetype's affinity. */
  hazardRequest?: readonly HazardKind[];
  /** Hazard kinds the encounter/pack forbids. */
  hazardForbid?: readonly HazardKind[];
}

/**
 * A battlefield for a procedural encounter. Deterministic in `seed`. Two passes: a structural
 * archetype (open cavern, pillared hall, chokepoint corridor, chasm split) stamps walls /
 * difficult terrain / cover and sets the deployment bands; then a majority-ranged pack adds a
 * difficult-terrain belt between the lines. The hazard-overlay pass lands in a later unit. The
 * board is guaranteed path-connected (see {@link stampConnected}). `opts.monsters` /
 * `opts.partyLevel` steer archetype selection; with neither, a lone open cavern is the default.
 */
export function makeBattlefield(
  kind: BattlefieldKind,
  seed: string,
  opts: MakeBattlefieldOpts = {},
): Battlefield {
  const base = `${seed}:battlefield:${kind}`;
  const features = deriveFeatures(opts.monsters ?? [], opts.partyLevel ?? 1, kind);
  const selected = selectArchetype(features, new Seed(`${base}:select`));
  const { bf, archetypeId } = stampConnected(selected, `${base}:stamp`, features);
  const archetype = ARCHETYPES[archetypeId];
  const bands = archetype.startBands(bf);
  if (features.rangedFraction >= RANGED_BELT_THRESHOLD) applyRangedBelt(bf, bands);
  bf.startBands = bands;

  if (opts.hazards ?? TUNING.BOARD.HAZARDS_ENABLED) {
    applyHazardOverlay(bf, archetype, features, `${base}:hazards`, {
      request: opts.hazardRequest,
      forbid: opts.hazardForbid,
    });
  }
  return bf;
}
