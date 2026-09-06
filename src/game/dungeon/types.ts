/**
 * Dungeon graph types. Rooms are plain data (POJO) — content is hydrated lazily on first entry.
 *
 * @module game/dungeon/types
 */

export type RoomKind =
  | 'entrance'
  | 'combat'
  | 'elite'
  | 'boss'
  | 'rest'
  | 'treasure'
  | 'shop'
  | 'event'
  | 'puzzle'
  | 'shrine'
  | 'god'
  | 'forge'
  | 'bloodAltar'
  | 'quietRoom'
  | 'stash'
  | 'reliquary'
  | 'boundAlly'
  | 'mercCamp'
  | 'gauntlet'
  | 'trappedCorridor'
  | 'arenaEchoes'
  | 'collapsingCavern'
  | 'cartographer';

/** Curated display names for room kinds — the raw enum leaks camelCase into the UI otherwise. */
const ROOM_LABELS: Record<RoomKind, string> = {
  entrance: 'Entrance',
  combat: 'Combat',
  elite: 'Elite',
  boss: 'Boss',
  rest: 'Rest',
  treasure: 'Treasure',
  shop: 'Shop',
  event: 'Event',
  puzzle: 'Puzzle',
  shrine: 'Shrine',
  god: 'Divine Trial',
  forge: 'Forge',
  bloodAltar: 'Blood Altar',
  quietRoom: 'Quiet Room',
  stash: 'Stash',
  reliquary: 'Reliquary',
  boundAlly: 'Bound Ally',
  mercCamp: 'Mercenary Camp',
  gauntlet: 'Gauntlet',
  trappedCorridor: 'Trapped Corridor',
  arenaEchoes: 'Arena of Echoes',
  collapsingCavern: 'Collapsing Cavern',
  cartographer: 'Cartographer',
};

/** Human-readable label for a room kind (falls back to the raw kind for anything unmapped). */
export function roomLabel(kind: RoomKind): string {
  return ROOM_LABELS[kind] ?? kind;
}

export type RoomState = 'locked' | 'available' | 'active' | 'cleared';

/** A landmark room gated behind a Force/Pick check (docs/core-gameplay-design.md §9). */
export interface RoomLock {
  /** Force/Pick DC tier, act-scaled by the generator. */
  tier: 'easy' | 'medium' | 'hard';
  /** An Athletics attempt has been spent. */
  forceTried?: boolean;
  /** A Sleight of Hand attempt has been spent. */
  pickTried?: boolean;
  /** Unlocked — via a key, a passed check, or the Keeper's Passkey. */
  opened?: boolean;
}

export interface RoomNode {
  id: string;
  kind: RoomKind;
  /** Dungeon floor, 1 = entrance .. N = boss. */
  floor: number;
  state: RoomState;
  /** Room ids reachable by moving forward from this room. */
  exits: string[];
  /** Elite toll (§9.2): destination ids among `exits` that are barred by an elite fight — the
   * per-edge risk/reward fork. The other exits are the safe route. */
  guardedExits?: string[];
  /** Set true once its content (encounter, loot, ...) has been generated. */
  hydrated: boolean;
  /** Treasure rooms only: a hoard — 4x gold + more items + Emberstone. Set by the generator. */
  hoard?: boolean;
  /** Puzzle rooms only: which `PUZZLE_VARIANTS` id runs here. Stamped by the generator. */
  variant?: string;
  /** Branch landmarks the generator gates behind a Force/Pick check (see §9). */
  lock?: RoomLock;
  /** Foresight (§9.2): the UI shows a room's kind when its floor ≤ current+1, or when a
   * Cartographer / Map Fragment has flipped this. Rooms further out render as a silhouette. */
  revealed?: boolean;
  /** One-way shortcut (§9.2): candidate landing room ids on the next floor. Set with a seeded
   * ~15% chance when this room is cleared; the player picks one to drop into. */
  shortcut?: string[];
}

export interface DungeonFloor {
  floor: number;
  roomIds: string[];
}

export interface DungeonMap {
  seed: string;
  floors: DungeonFloor[];
  rooms: Record<string, RoomNode>;
  entranceId: string;
  bossId: string;
}
