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
import { TUNING } from '../config/tuning';
import { DEFAULT_DUNGEON, roomTypeWeights, type DungeonConfig } from './config';
import type { DungeonMap, RoomKind, RoomNode } from './types';
import { actOf } from '../rooms/events';
import { pickPuzzleVariant } from '../rooms/puzzles';

/** Room kinds whose reward is large enough that two shouldn't sit back-to-back on one path. */
const BIG_ROOMS: ReadonlySet<RoomKind> = new Set([
  'shop',
  'treasure',
  'event',
  'god',
  'forge',
  'puzzle',
  'bloodAltar',
  'stash',
  'reliquary',
  'boundAlly',
  'mercCamp',
  'gauntlet',
  'trappedCorridor',
  'arenaEchoes',
  'collapsingCavern',
  'cartographer',
]);

/** The §12 "special" room kinds. Rare by weight, and further thinned by `capSpecials()`:
 * each kind appears at most once per run and no more than `SPECIALS_BUDGET` in total
 * (docs/core-gameplay-design.md §12.7). */
const SPECIAL_KINDS: ReadonlySet<RoomKind> = new Set([
  'bloodAltar',
  'quietRoom',
  'stash',
  'reliquary',
  'boundAlly',
  'mercCamp',
  'gauntlet',
  'trappedCorridor',
  'arenaEchoes',
  'collapsingCavern',
  'cartographer',
]);
const SPECIALS_BUDGET = 6;

class Builder {
  private rng: Seed;
  private rooms: Record<string, RoomNode> = {};
  private floors: string[][] = [];
  private counter = 0;
  /** Floors in a row each kind has gone unplaced, raising its pick chance on later floors so the
   * run never starves of shops / rests / specials. Counted in floors, not in base weight: owing
   * weight made common kinds snowball and all but erased the rare ones. */
  private debt: Partial<Record<RoomKind, number>> = {};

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
      return Math.min(branchingFactor, Math.max(2, prevCount + this.rng.nextInt(0, 1)));
    }
    if (floor <= Math.ceil(totalFloors * 0.5)) {
      return Math.min(branchingFactor, prevCount + this.rng.nextInt(0, 2));
    }
    if (remaining <= Math.ceil(totalFloors * 0.25)) {
      // At least two rooms at the last market (see `guarantee`), so there is a way round it.
      if (remaining <= 2) return Math.max(remaining, prevCount - this.rng.nextInt(1, 2));
      return Math.max(3, prevCount); // landmarks fill these floors: any narrower squeezes out fights
    }
    return Math.min(branchingFactor, Math.max(3, prevCount));
  }

  /** Fill one floor's rooms from a debt-weighted bag over the floor's base weight table. */
  private pickFloorKinds(floor: number, count: number): RoomKind[] {
    const base = roomTypeWeights(floor / this.config.totalFloors);
    const placed = new Set<RoomKind>();
    const kinds: RoomKind[] = [];
    for (let i = 0; i < count; i++) {
      const entries = base.map(
        ([kind, w]) =>
          [kind, w * (1 + (this.debt[kind] ?? 0) * TUNING.ROOM_DEBT_GAIN)] as [RoomKind, number],
      );
      const kind = weightedPick(entries, { nextFloat: () => this.rng.nextFloat() });
      this.debt[kind] = 0;
      placed.add(kind);
      kinds.push(kind);
    }
    // Kinds the floor could have offered but didn't accrue debt.
    for (const [kind] of base) {
      if (!placed.has(kind)) this.debt[kind] = (this.debt[kind] ?? 0) + 1;
    }
    return kinds;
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
      if (this.rng.nextFloat() < this.config.convergenceRate) {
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
    const { totalFloors } = this.config;

    const entrance = this.newRoom('entrance', 1);
    entrance.state = 'available';
    this.floors.push([entrance.id]);

    for (let floor = 2; floor < totalFloors; floor++) {
      const prevIds = this.floors[this.floors.length - 1];
      const prev = prevIds.map((id) => this.rooms[id]);
      const count = this.roomCount(floor, prev.length);
      const kinds = this.pickFloorKinds(floor, count);
      const current = kinds.map((k) => this.newRoom(k, floor));
      this.connect(prev, current);
      this.floors.push(current.map((r) => r.id));
    }

    // Boss floor.
    const boss = this.newRoom('boss', totalFloors);
    const preBoss = this.floors[this.floors.length - 1].map((id) => this.rooms[id]);
    for (const r of preBoss) if (!r.exits.includes(boss.id)) r.exits.push(boss.id);
    this.floors.push([boss.id]);

    this.guarantee();

    return {
      seed: this.seed,
      floors: this.floors.map((roomIds, i) => ({ floor: i + 1, roomIds })),
      rooms: this.rooms,
      entranceId: entrance.id,
      bossId: boss.id,
    };
  }

  /**
   * Post-process pass: relabel a few rooms so pacing landmarks always exist, then break any
   * back-to-back "big room" adjacency. Only ever changes a room's `kind` — never its edges,
   * `floor`, or the id counter — so `validateConnectivity` and determinism are untouched. On a
   * short config (e.g. the 4-floor slice) each step is best-effort: it silently skips a floor
   * with no free room to convert.
   */
  private guarantee(): void {
    const N = this.config.totalFloors;
    const locked = new Set<string>();

    const roomsOnFloor = (floor: number): RoomNode[] =>
      (this.floors[floor - 1] ?? []).map((id) => this.rooms[id]);

    const isInterior = (floor: number): boolean => floor >= 2 && floor <= N - 1;

    /** Ensure floor `floor` has at least one `kind` room; convert a free room if needed. Always
     * `locked`s the resulting landmark (natural or converted) so a later step can't clobber it. */
    const ensure = (floor: number, kind: RoomKind): void => {
      if (!isInterior(floor)) return;
      const rooms = roomsOnFloor(floor);
      const existing = rooms.find((r) => r.kind === kind);
      if (existing) {
        locked.add(existing.id);
        return;
      }
      const free = rooms.filter(
        (r) => r.kind !== 'entrance' && r.kind !== 'boss' && !locked.has(r.id),
      );
      if (free.length === 0) return;
      const combats = free.filter((r) => r.kind === 'combat');
      const target = this.rng.choice(combats.length > 0 ? combats : free);
      target.kind = kind;
      locked.add(target.id);
    };

    /** No BIG room leads only to more BIG rooms: there is always a fight on the way. Demotes an
     * unlocked exit, or the room itself when every exit is a locked landmark. Breaking *every*
     * BIG→BIG edge instead left no space for shops and specials between the landmarks. */
    const deCluster = (): void => {
      for (const room of Object.values(this.rooms)) {
        if (!BIG_ROOMS.has(room.kind)) continue;
        const exits = room.exits.map((id) => this.rooms[id]);
        if (!exits.every((r) => BIG_ROOMS.has(r.kind))) continue;
        const open = exits.find((r) => !locked.has(r.id));
        if (open) open.kind = 'combat';
        else if (!locked.has(room.id)) room.kind = 'combat';
      }
    };

    // (a) rest cadence — unchanged behaviour, now via ensure().
    for (let f = this.config.restEveryFloors; f < N; f += this.config.restEveryFloors) {
      ensure(f, 'rest');
    }
    // (a') a rest immediately before the boss.
    ensure(N - 1, 'rest');
    // (a'') a last market the floor before that: later steps find no room for one in the final
    // third. Too short a dungeon keeps its few rooms.
    if (N >= 8) ensure(N - 2, 'shop');
    // (b) mid-act treasure, each marked a hoard (4x gold + Emberstone).
    const markHoard = (floor: number): void => {
      const t = roomsOnFloor(floor).find((r) => r.kind === 'treasure');
      if (t) t.hoard = true;
    };
    ensure(Math.ceil(N / 3), 'treasure');
    ensure(Math.ceil((2 * N) / 3), 'treasure');
    markHoard(Math.ceil(N / 3));
    markHoard(Math.ceil((2 * N) / 3));
    // (b2) de-cluster natural BIG rooms before the per-third guarantees land their landmarks.
    deCluster();
    // (c) at least one event per act-third. If a floor in the range already rolled an event
    // naturally, lock it so the adjacency pass below can't demote it; otherwise convert one.
    const thirds: Array<[number, number]> = [
      [2, Math.ceil(N / 3)],
      [Math.ceil(N / 3) + 1, Math.ceil((2 * N) / 3)],
      [Math.ceil((2 * N) / 3) + 1, N - 1],
    ];
    /** Would converting a room on `floor` put a BIG room next to a locked BIG landmark? */
    const touchesLockedBig = (floor: number): boolean => {
      const here = new Set(this.floors[floor - 1] ?? []);
      for (const r of Object.values(this.rooms)) {
        if (!locked.has(r.id) || !BIG_ROOMS.has(r.kind)) continue;
        if (r.exits.some((e) => here.has(e))) return true; // locked landmark feeds this floor
        if (here.has(r.id)) return true;
        if ([...here].some((id) => this.rooms[id].exits.includes(r.id))) return true; // floor feeds it
      }
      return false;
    };

    for (const [lo, hi] of thirds) {
      if (lo > hi) continue;
      let existing: RoomNode | undefined;
      const candidates: number[] = [];
      for (let f = lo; f <= hi; f++) {
        const rooms = roomsOnFloor(f);
        if (!existing) existing = rooms.find((r) => r.kind === 'event');
        if (rooms.some((r) => r.kind !== 'entrance' && r.kind !== 'boss' && !locked.has(r.id))) {
          candidates.push(f);
        }
      }
      if (existing) {
        locked.add(existing.id);
      } else if (candidates.length > 0) {
        const clear = candidates.filter((f) => !touchesLockedBig(f));
        ensure(this.rng.choice(clear.length > 0 ? clear : candidates), 'event');
      }
    }

    // (c2) exactly one god room per act-third (docs/core-gameplay-design.md §2.2, §5). Locked so
    // the adjacency pass can't demote it; prefer a floor not adjacent to another locked landmark.
    for (const [lo, hi] of thirds) {
      if (lo > hi) continue;
      let hasGod = false;
      const candidates: number[] = [];
      for (let f = lo; f <= hi; f++) {
        const rooms = roomsOnFloor(f);
        if (rooms.some((r) => r.kind === 'god')) hasGod = true;
        if (rooms.some((r) => r.kind !== 'entrance' && r.kind !== 'boss' && !locked.has(r.id))) {
          candidates.push(f);
        }
      }
      if (hasGod) {
        for (let f = lo; f <= hi; f++) {
          const g = roomsOnFloor(f).find((r) => r.kind === 'god');
          if (g) {
            locked.add(g.id);
            break;
          }
        }
      } else if (candidates.length > 0) {
        const clear = candidates.filter((f) => !touchesLockedBig(f));
        ensure(this.rng.choice(clear.length > 0 ? clear : candidates), 'god');
      }
    }

    // (c3) one forge per act-third for acts 2 & 3 only (docs §7 — upgrades are pointless at L1-4).
    // Locked like the god landmark so the de-cluster pass can't demote it.
    for (const [lo, hi] of [thirds[1], thirds[2]]) {
      if (lo > hi) continue;
      let hasForge = false;
      const candidates: number[] = [];
      for (let f = lo; f <= hi; f++) {
        const rooms = roomsOnFloor(f);
        if (rooms.some((r) => r.kind === 'forge')) hasForge = true;
        if (rooms.some((r) => r.kind !== 'entrance' && r.kind !== 'boss' && !locked.has(r.id))) {
          candidates.push(f);
        }
      }
      if (hasForge) {
        for (let f = lo; f <= hi; f++) {
          const g = roomsOnFloor(f).find((r) => r.kind === 'forge');
          if (g) {
            locked.add(g.id);
            break;
          }
        }
      } else if (candidates.length > 0) {
        const clear = candidates.filter((f) => !touchesLockedBig(f));
        ensure(this.rng.choice(clear.length > 0 ? clear : candidates), 'forge');
      }
    }

    // (c4) one puzzle per act-third (docs/core-gameplay-design.md §6). Locked like the god
    // landmark so the de-cluster pass can't demote it; prefer a floor clear of other landmarks.
    for (const [lo, hi] of thirds) {
      if (lo > hi) continue;
      let hasPuzzle = false;
      const candidates: number[] = [];
      for (let f = lo; f <= hi; f++) {
        const rooms = roomsOnFloor(f);
        if (rooms.some((r) => r.kind === 'puzzle')) hasPuzzle = true;
        if (rooms.some((r) => r.kind !== 'entrance' && r.kind !== 'boss' && !locked.has(r.id))) {
          candidates.push(f);
        }
      }
      if (hasPuzzle) {
        for (let f = lo; f <= hi; f++) {
          const g = roomsOnFloor(f).find((r) => r.kind === 'puzzle');
          if (g) {
            locked.add(g.id);
            break;
          }
        }
      } else if (candidates.length > 0) {
        const clear = candidates.filter((f) => !touchesLockedBig(f));
        ensure(this.rng.choice(clear.length > 0 ? clear : candidates), 'puzzle');
      }
    }

    // (c6) §12.7 specials cap: walk rooms in floor order and demote to `combat` any §12 special
    // that repeats a kind already seen, or that exceeds SPECIALS_BUDGET for the run. Pure `kind`
    // mutation, no `this.rng` draw — determinism + connectivity hold.
    const seenSpecials = new Set<RoomKind>();
    let specialCount = 0;
    for (const floorIds of this.floors) {
      for (const id of floorIds) {
        const room = this.rooms[id];
        if (!SPECIAL_KINDS.has(room.kind)) continue;
        if (seenSpecials.has(room.kind) || specialCount >= SPECIALS_BUDGET) {
          room.kind = 'combat';
          delete room.variant;
          continue;
        }
        seenSpecials.add(room.kind);
        specialCount += 1;
      }
    }

    // (c7) a merchant per act and, from act 2, two specials per act. Landmarks fill about half the
    // map, so the bag alone almost never placed either. Only plain fights are converted, and only on
    // a floor that keeps another fight, so a route through combat always stays open.
    const convert = (lo: number, hi: number, pick: (floor: number) => RoomKind | undefined) => {
      const spots = [];
      for (let f = lo; f <= hi; f++) {
        const fights = roomsOnFloor(f).filter((r) => r.kind === 'combat' || r.kind === 'elite');
        if (fights.length > 1) spots.push(...fights.filter((r) => r.kind === 'combat'));
      }
      if (spots.length === 0) return;
      const room = this.rng.choice(spots);
      const kind = pick(room.floor);
      if (!kind) return;
      room.kind = kind;
      locked.add(room.id);
    };
    thirds.forEach(([lo, hi], act) => {
      const shops = Object.values(this.rooms).filter(
        (r) => r.kind === 'shop' && r.floor >= lo && r.floor <= hi,
      );
      for (const r of shops) locked.add(r.id); // or the last de-cluster makes them fights again
      if (shops.length === 0) convert(lo, hi, () => 'shop');
      for (let i = 0; act > 0 && i < 2 && specialCount < SPECIALS_BUDGET; i++) {
        convert(lo, hi, (floor) => {
          const fresh = roomTypeWeights(floor / N)
            .map(([kind]) => kind)
            .filter((k) => SPECIAL_KINDS.has(k) && !seenSpecials.has(k));
          if (fresh.length === 0) return undefined;
          const kind = this.rng.choice(fresh);
          seenSpecials.add(kind);
          specialCount += 1;
          return kind;
        });
      }
    });

    // (d) final de-cluster after the per-third guarantees. Only unlocked BIG rooms are demoted,
    // so guaranteed landmarks survive; a guaranteed↔guaranteed adjacency (both locked) is left.
    deCluster();

    // (c5) stamp a variant onto every puzzle room. Order-independent, no `kind` change, and
    // `pickPuzzleVariant` is pure-seeded (never touches `this.rng`) so determinism holds.
    for (const room of Object.values(this.rooms)) {
      if (room.kind === 'puzzle' && !room.variant) {
        room.variant = pickPuzzleVariant(
          `${this.seed}:${room.id}:pv`,
          actOf(room.floor, N),
        ).id;
      }
    }

    // (e) lock one branch landmark per act-third (docs/core-gameplay-design.md §9). Only a room
    // on a ≥2-room floor that keeps an unlocked, non-terminal sibling as the bypass — so the run
    // can always route around it. Sets `lock` only (no kind/exit change); `this.rng.choice`
    // shifts the stream like (c2)–(c4). Skipped on the short vertical-slice config.
    const lockable = (r: RoomNode): boolean =>
      N >= 8 &&
      (r.kind === 'forge' ||
        r.kind === 'god' ||
        (r.kind === 'treasure' && !!r.hoard) ||
        (r.kind === 'puzzle' && r.variant === 'vault'));
    const TIER_BY_ACT = ['easy', 'medium', 'hard'] as const;
    const bossId = this.floors[this.floors.length - 1][0];
    /** True iff every room still has an all-unlocked path onward to the boss — so no matter which
     * room the party walks into (or picks its way into), a lock can always be routed around. */
    const everyRoomEscapesUnlocked = (): boolean => {
      // BFS backward from the boss over reversed edges, never entering a locked room.
      const preds = new Map<string, string[]>();
      for (const r of Object.values(this.rooms)) {
        for (const e of r.exits) (preds.get(e) ?? preds.set(e, []).get(e)!).push(r.id);
      }
      const seen = new Set<string>([bossId]);
      const queue = [bossId];
      while (queue.length) {
        const id = queue.shift()!;
        for (const p of preds.get(id) ?? []) {
          if (seen.has(p) || this.rooms[p].lock) continue;
          seen.add(p);
          queue.push(p);
        }
      }
      return Object.values(this.rooms).every(
        (r) => seen.has(r.id) || (r.lock && r.exits.some((e) => seen.has(e))),
      );
    };
    for (const [lo, hi] of thirds) {
      if (lo > hi) continue;
      const cands: RoomNode[] = [];
      for (let f = lo; f <= hi; f++) {
        const rooms = roomsOnFloor(f);
        if (rooms.length < 2) continue;
        for (const r of rooms) {
          if (
            lockable(r) &&
            !r.lock &&
            rooms.some(
              (s) => s.id !== r.id && !s.lock && s.kind !== 'entrance' && s.kind !== 'boss',
            )
          ) {
            cands.push(r);
          }
        }
      }
      // Try candidates in random order; keep the first lock that dead-ends no room.
      for (const pick of this.rng.shuffle([...cands])) {
        pick.lock = { tier: TIER_BY_ACT[actOf(pick.floor, N) - 1] };
        if (everyRoomEscapesUnlocked()) break;
        delete pick.lock; // would strand the party somewhere — undo and try the next candidate
      }
    }

    // (f) elite toll (docs/core-gameplay-design.md §9.2): gate one edge per act-third into a
    // high-value branch behind an elite fight, leaving an unguarded sibling edge as the safe
    // route. Sets `guardedExits` only. Runs strictly after (e) — the last RNG consumer — so no
    // existing seed's kind/lock layout shifts. Skipped on the short slice config (N < 8).
    if (N >= 8) {
      /** Like `everyRoomEscapesUnlocked`, but a guarded edge is also untraversable — so every
       * room keeps a path to the boss that needs neither a lock nor an elite fight. */
      const everyRoomEscapesTollFree = (): boolean => {
        const preds = new Map<string, string[]>();
        for (const r of Object.values(this.rooms)) {
          for (const e of r.exits) {
            if (r.guardedExits?.includes(e)) continue;
            (preds.get(e) ?? preds.set(e, []).get(e)!).push(r.id);
          }
        }
        const seen = new Set<string>([bossId]);
        const queue = [bossId];
        while (queue.length) {
          const id = queue.shift()!;
          for (const p of preds.get(id) ?? []) {
            if (seen.has(p) || this.rooms[p].lock) continue;
            seen.add(p);
            queue.push(p);
          }
        }
        return Object.values(this.rooms).every(
          (r) =>
            seen.has(r.id) ||
            (r.lock && r.exits.some((e) => seen.has(e) && !r.guardedExits?.includes(e))),
        );
      };
      for (const [lo, hi] of thirds) {
        if (lo > hi) continue;
        const cands: Array<{ from: RoomNode; to: string }> = [];
        for (let f = lo; f <= hi; f++) {
          for (const from of roomsOnFloor(f)) {
            if (from.exits.length < 2) continue;
            for (const to of from.exits) {
              const dst = this.rooms[to];
              // Guard a high-value branch that isn't already locked, and only when `from` keeps
              // another forward edge to an unlocked, un-guarded room as the bypass.
              if (!lockable(dst) || dst.lock) continue;
              const hasBypass = from.exits.some(
                (o) => o !== to && !this.rooms[o].lock && !(from.guardedExits ?? []).includes(o),
              );
              if (hasBypass) cands.push({ from, to });
            }
          }
        }
        for (const pick of this.rng.shuffle([...cands])) {
          pick.from.guardedExits = [...(pick.from.guardedExits ?? []), pick.to];
          if (everyRoomEscapesTollFree()) break;
          pick.from.guardedExits = pick.from.guardedExits.filter((x) => x !== pick.to);
          if (pick.from.guardedExits.length === 0) delete pick.from.guardedExits;
        }
      }
    }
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
