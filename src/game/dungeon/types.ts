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
  | 'forge';

export type RoomState = 'locked' | 'available' | 'active' | 'cleared';

export interface RoomNode {
  id: string;
  kind: RoomKind;
  /** Dungeon floor, 1 = entrance .. N = boss. */
  floor: number;
  state: RoomState;
  /** Room ids reachable by moving forward from this room. */
  exits: string[];
  /** Set true once its content (encounter, loot, ...) has been generated. */
  hydrated: boolean;
  /** Treasure rooms only: a hoard — 4x gold + more items + Emberstone. Set by the generator. */
  hoard?: boolean;
  /** Puzzle rooms only: which `PUZZLE_VARIANTS` id runs here. Stamped by the generator. */
  variant?: string;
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
