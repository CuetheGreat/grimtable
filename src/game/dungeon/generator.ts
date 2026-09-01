/**
 * Procedural dungeon graph generator. Ports the layered algorithm from
 * dungeon-roguelike/src/integration/dungeonGenerator.ts: an entrance floor, procedural interior
 * floors with a difficulty-curved room count, a boss on the last floor, forced rest rooms on a
 * cadence, and a connection pass that guarantees a path from entrance to boss. Emits plain
 * `RoomNode` data (config-driven), not a class.
 *
 * @module game/dungeon/generator
 */

import { Seed } from '../rng/seed';
import { weightedPick } from '../../utils/weightedPick';
import { DEFAULT_DUNGEON, roomTypeWeights, type DungeonConfig } from './config';
import type { DungeonMap, RoomKind, RoomNode } from './types';

class Builder {
  private rng: Seed;
  private rooms: Record<string, RoomNode> = {};
  private floors: string[][] = [];
  private counter = 0;

  constructor(
    private seed: string,
    private config: DungeonConfig,
  ) {
    this.rng = new Seed(`${seed}:dungeon`);
  }

  private newRoom(kind: RoomKind, floor: number): RoomNode {
    const id = `f${floor}-r${++this.counter}`;
    const room: RoomNode = { id, kind, floor, state: 'locked', exits: [], hydrated: false };
    this.rooms[id] = room;
    return room;
  }

  private roomCount(floor: number, prevCount: number): number {
    const { totalFloors, branchingFactor } = this.config;
    const remaining = totalFloors - floor;
    if (floor <= Math.ceil(totalFloors * 0.25)) {
      return Math.min(branchingFactor, prevCount + this.rng.nextInt(0, 1));
    }
    if (floor <= Math.ceil(totalFloors * 0.5)) {
      return Math.min(branchingFactor, prevCount + this.rng.nextInt(0, 2));
    }
    if (remaining <= Math.ceil(totalFloors * 0.25)) {
      if (remaining <= 2) return Math.max(1, prevCount - this.rng.nextInt(1, 2));
      return Math.max(1, prevCount - this.rng.nextInt(0, 1));
    }
    return Math.max(2, prevCount + this.rng.nextInt(-1, 1));
  }

  private pickKind(floor: number): RoomKind {
    const progress = floor / this.config.totalFloors;
    return weightedPick(roomTypeWeights(progress), { nextFloat: () => this.rng.nextFloat() });
  }

  private connect(from: RoomNode[], to: RoomNode[]): void {
    const link = (a: RoomNode, b: RoomNode) => {
      if (!a.exits.includes(b.id)) a.exits.push(b.id);
    };
    const incoming = new Set<string>();

    // Every source room gets a forward edge.
    for (const src of from) {
      const dst = this.rng.choice(to);
      link(src, dst);
      incoming.add(dst.id);
    }
    // Extra cross-connections.
    for (const src of from) {
      const wantsTwo =
        to.length > from.length
          ? this.rng.nextFloat() < 0.5
          : to.length === from.length && this.rng.nextFloat() < this.config.convergenceRate;
      if (wantsTwo) {
        const options = to.filter((r) => !src.exits.includes(r.id));
        if (options.length > 0) {
          const dst = this.rng.choice(options);
          link(src, dst);
          incoming.add(dst.id);
        }
      }
    }
    // Every target room gets at least one incoming edge.
    for (const dst of to) {
      if (!incoming.has(dst.id)) {
        link(this.rng.choice(from), dst);
      }
    }
  }

  build(): DungeonMap {
    const { totalFloors, restEveryFloors } = this.config;

    const entrance = this.newRoom('entrance', 1);
    entrance.state = 'available';
    this.floors.push([entrance.id]);

    for (let floor = 2; floor < totalFloors; floor++) {
      const prevIds = this.floors[this.floors.length - 1];
      const prev = prevIds.map((id) => this.rooms[id]);
      const count = this.roomCount(floor, prev.length);
      const current = Array.from({ length: count }, () => this.newRoom(this.pickKind(floor), floor));
      this.connect(prev, current);
      this.floors.push(current.map((r) => r.id));
    }

    // Boss floor.
    const boss = this.newRoom('boss', totalFloors);
    const preBoss = this.floors[this.floors.length - 1].map((id) => this.rooms[id]);
    for (const r of preBoss) if (!r.exits.includes(boss.id)) r.exits.push(boss.id);
    this.floors.push([boss.id]);

    // Force a rest room onto the cadence floors (convert a combat room if possible).
    for (let floor = restEveryFloors; floor < totalFloors; floor += restEveryFloors) {
      const ids = this.floors[floor - 1] ?? [];
      const combat = ids.map((id) => this.rooms[id]).filter((r) => r.kind === 'combat');
      const target = combat.length > 0 ? this.rng.choice(combat) : this.rooms[this.rng.choice(ids)];
      if (target && target.kind !== 'boss' && target.kind !== 'entrance') target.kind = 'rest';
    }

    return {
      seed: this.seed,
      floors: this.floors.map((roomIds, i) => ({ floor: i + 1, roomIds })),
      rooms: this.rooms,
      entranceId: entrance.id,
      bossId: boss.id,
    };
  }
}

/** Generate a dungeon graph for `seed`. */
export function generateDungeon(seed: string, config: DungeonConfig = DEFAULT_DUNGEON): DungeonMap {
  return new Builder(seed, config).build();
}

/**
 * Structural checks on a generated map: every interior room has an incoming and an outgoing edge,
 * the entrance reaches floor 2, every pre-boss room links to the boss, and BFS from the entrance
 * reaches the boss. Returns an array of problems (empty = valid).
 */
export function validateConnectivity(map: DungeonMap): string[] {
  const errors: string[] = [];
  const { rooms, floors } = map;

  const incomingTo = new Map<string, number>();
  for (const room of Object.values(rooms)) {
    for (const exit of room.exits) incomingTo.set(exit, (incomingTo.get(exit) ?? 0) + 1);
  }

  for (let i = 1; i < floors.length - 1; i++) {
    for (const id of floors[i].roomIds) {
      const room = rooms[id];
      if ((incomingTo.get(id) ?? 0) === 0) errors.push(`${id} (floor ${room.floor}) has no incoming edge`);
      const nextIds = new Set(floors[i + 1].roomIds);
      if (!room.exits.some((e) => nextIds.has(e))) {
        errors.push(`${id} (floor ${room.floor}) has no edge to floor ${room.floor + 1}`);
      }
    }
  }

  const bfs = new Set<string>([map.entranceId]);
  const queue = [map.entranceId];
  while (queue.length) {
    const id = queue.shift()!;
    for (const exit of rooms[id].exits) {
      if (!bfs.has(exit)) {
        bfs.add(exit);
        queue.push(exit);
      }
    }
  }
  if (!bfs.has(map.bossId)) errors.push('no path from entrance to boss');

  return errors;
}
