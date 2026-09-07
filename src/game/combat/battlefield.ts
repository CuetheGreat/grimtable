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
import { ckey } from './grid';
import type { Monster } from './Monster';
import type { HazardKind } from './hazards';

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
 * A battlefield for a procedural encounter. Deterministic in `seed`. Obstacle density is
 * deliberately light for now — walls and difficult terrain are populated more aggressively by the
 * tactical-depth phase, gated on the balance sim. Boss rooms get a couple of pillars so a lone
 * apex creature is not simply kited around an empty field.
 */
export function makeBattlefield(
  kind: BattlefieldKind,
  seed: string,
  // `_`-prefixed: accepted now so every call site can be updated once; consumed by the
  // archetype-selection unit, which drops the underscore.
  _opts: MakeBattlefieldOpts = {},
): Battlefield {
  const bf = blankBattlefield();
  const rng = new Seed(`${seed}:battlefield:${kind}`);
  const set = (arr: boolean[], c: Coord) => {
    if (c.x >= 0 && c.y >= 0 && c.x < bf.width && c.y < bf.height) arr[idx(bf, c)] = true;
  };

  const placed = new Set<string>();
  const midX = () => rng.nextInt(5, bf.width - 6);
  const midY = () => rng.nextInt(1, bf.height - 2);

  // A scatter of low cover across the mid-field (never in the deployment columns).
  const coverCount = kind === 'boss' ? 5 : rng.nextInt(2, 4);
  for (let i = 0; i < coverCount; i++) {
    const c = { x: midX(), y: midY() };
    if (placed.has(ckey(c))) continue;
    placed.add(ckey(c));
    set(bf.halfCover, c);
  }

  // One or two small patches of difficult terrain — rough ground the party routes around or
  // eats the movement cost through. Never a full-width band (that would wall the board off).
  const patches = kind === 'boss' ? 2 : rng.nextInt(1, 2);
  const tidx = (c: Coord) => c.y * bf.width + c.x;
  for (let p = 0; p < patches; p++) {
    const anchor = { x: midX(), y: midY() };
    for (let k = 0; k < 3; k++) {
      const c = { x: anchor.x + (k % 2), y: anchor.y + (k < 2 ? 0 : 1) };
      if (c.x < 5 || c.x >= bf.width - 2 || c.y < 1 || c.y >= bf.height - 1) continue;
      if (placed.has(ckey(c))) continue;
      placed.add(ckey(c));
      bf.terrain[tidx(c)] = 'difficult';
    }
  }

  // Boss rooms: two solid pillars to break sightlines and give the boss a chokepoint to hold.
  if (kind === 'boss') {
    for (const c of [
      { x: 9, y: 4 },
      { x: 10, y: 9 },
    ]) {
      set(bf.wall, c);
    }
  }

  return bf;
}
