/**
 * Coordinates a fight on a square grid: owns the party and the monsters, tracks each combatant's
 * `{x,y}` square, and drives turn order through the vendored `Encounter` (initiative, rounds,
 * skip-the-downed). The grid replacement for `BandEncounter` — the turn-order / HP-sync / outcome
 * surface is identical; the positional surface is coordinates plus line of sight, cover, reachable
 * squares, and pathfinding, all delegated to {@link module:game/combat/grid}.
 *
 * @module game/combat/GridEncounter
 */

import { Encounter, type Combatant } from '../../engine/encounter';
import { rollDie } from '../../engine/dice';
import { Character } from '../../engine/character';
import { Seed } from '../rng/seed';
import { TUNING } from '../config/tuning';
import type { Party } from '../party/Party';
import { Monster } from './Monster';
import {
  adjacent,
  chebyshevFeet,
  coverBetween as coverBetweenPos,
  flanking,
  lineOfSight as losPos,
  pathTo,
  reachable as reachableFrom,
  stepToward as stepTowardPos,
  within,
  type Coord,
  type MoveOpts,
  type ReachEntry,
} from './grid';
import {
  blankBattlefield,
  entryCostFt,
  isWallAt,
  obstacleAt,
  zonesAt as zonesAtBf,
  type Battlefield,
  type Zone,
} from './battlefield';

export type Side = 'party' | 'monsters';

export interface GridSlot {
  id: string;
  side: Side;
  ref: Character | Monster;
  pos: Coord;
}

export interface GridEncounterOptions {
  party: Party;
  monsters: Monster[];
  /** Temporary party-side combatants (Bound Ally / Mercenary Camp) — AI-controlled Monsters. */
  allies?: Monster[];
  /** Flat bonus added to every PC's initiative roll (a Blessing effect). */
  initiativeBonus?: number;
  /** The board. Defaults to an empty 20×14 field. */
  battlefield?: Battlefield;
  /** Seeds deterministic start-position assignment when `partyStart` / `monsterStart` are absent. */
  seed?: string;
  /** Explicit start square per PC name (test / carry-over override). */
  partyStart?: Record<string, Coord>;
  /** Explicit start square per monster instance label. */
  monsterStart?: Record<string, Coord>;
}

const DEFAULT_SPEED_FT = 30;

export class GridEncounter {
  readonly party: Party;
  readonly monsters: Monster[];
  readonly allies: Monster[];
  readonly battlefield: Battlefield;
  private slots = new Map<string, GridSlot>();
  private encounter: Encounter;

  constructor(options: GridEncounterOptions) {
    this.party = options.party;
    this.monsters = options.monsters;
    this.allies = options.allies ?? [];
    this.battlefield = options.battlefield ?? blankBattlefield();

    const combatants: Combatant[] = [];
    const partyRefs = [
      ...options.party.members.map((pc) => ({ ref: pc as Character | Monster, side: 'party' as Side })),
      ...this.allies.map((a) => ({ ref: a as Character | Monster, side: 'party' as Side })),
    ];
    const monsterRefs = options.monsters.map((m) => ({
      ref: m as Character | Monster,
      side: 'monsters' as Side,
    }));

    const placements = this.assignStartPositions(
      partyRefs.map((r) => r.ref),
      options.monsters,
      options.seed ?? 'grid',
      options.partyStart,
      options.monsterStart,
    );

    for (const { ref, side } of [...partyRefs, ...monsterRefs]) {
      const id = ref.name;
      const pos = placements.get(id) ?? { x: 0, y: 0 };
      this.slots.set(id, { id, side, ref, pos });
      if (ref instanceof Character) {
        combatants.push({
          name: ref.name,
          ac: ref.effectiveAC(),
          hp: ref.hp,
          maxHp: ref.maxHP,
          initiative:
            rollDie(20) +
            ref.abilityModifier('dex') +
            ((ref.feats ?? []).includes('Alert') ? ref.proficiencyBonus : 0) +
            (options.initiativeBonus ?? 0),
          isPersistedCharacter: true,
          xp: 0,
          team: 'party',
          conditions: ref.conditions,
        });
      } else {
        combatants.push({
          name: ref.name,
          ac: ref.ac,
          hp: ref.hp,
          maxHp: ref.maxHp,
          initiative: rollDie(20) + ref.abilityMod('dex') + (side === 'party' ? options.initiativeBonus ?? 0 : 0),
          isPersistedCharacter: false,
          xp: side === 'party' ? 0 : ref.xp,
          team: side === 'party' ? 'party' : 'monsters',
          monsterName: ref.block.name,
          conditions: ref.conditions,
        });
      }
    }

    this.encounter = new Encounter(combatants);
    this.sync();
  }

  /* ---------------------------------------------------------------------- */
  /*  Start placement                                                       */
  /* ---------------------------------------------------------------------- */

  private assignStartPositions(
    partyRefs: Array<Character | Monster>,
    monsters: Monster[],
    seed: string,
    partyStart?: Record<string, Coord>,
    monsterStart?: Record<string, Coord>,
  ): Map<string, Coord> {
    const out = new Map<string, Coord>();
    const rng = new Seed(`${seed}:positions`);
    const bf = this.battlefield;
    const midRow = Math.floor(bf.height / 2);

    const columnSquares = (cols: number[]): Coord[] => {
      const cells: Coord[] = [];
      // Fill outward from the mid row so a small group clusters at centre.
      const rowOrder: number[] = [midRow];
      for (let d = 1; d < bf.height; d++) {
        if (midRow - d >= 0) rowOrder.push(midRow - d);
        if (midRow + d < bf.height) rowOrder.push(midRow + d);
      }
      for (const y of rowOrder) {
        for (const x of cols) {
          const c = { x, y };
          if (!isWallAt(bf, c)) cells.push(c);
        }
      }
      return cells;
    };

    const place = (
      refs: Array<Character | Monster>,
      cols: number[],
      overrides?: Record<string, Coord>,
    ) => {
      const free = columnSquares(cols);
      // A little jitter so runs don't all open in an identical formation.
      if (free.length > refs.length) rng.shuffle(free.slice(0, Math.min(free.length, refs.length + 4)));
      let cursor = 0;
      for (const ref of refs) {
        const override = overrides?.[ref.name];
        if (override) {
          out.set(ref.name, override);
          continue;
        }
        const spot = free[cursor++] ?? { x: cols[0], y: Math.min(bf.height - 1, cursor) };
        out.set(ref.name, spot);
      }
    };

    // Party on the left edge; monsters `START_SEPARATION` columns further in (kept tight so the
    // fight joins fast — a wide gap hands the party free ranged rounds; see TUNING.GRID).
    const partyCols = [1, 2, 3];
    const sep = Math.max(2, TUNING.GRID.START_SEPARATION);
    const monsterCols = [partyCols[2] + sep, partyCols[1] + sep, partyCols[0] + sep].map((x) =>
      Math.min(x, bf.width - 2),
    );
    place(partyRefs, partyCols, partyStart);
    place(monsters, monsterCols, monsterStart);
    return out;
  }

  /* ---------------------------------------------------------------------- */
  /*  Turn order / sync — identical to BandEncounter                        */
  /* ---------------------------------------------------------------------- */

  sync(): void {
    for (const c of this.encounter.combatants) {
      const slot = this.slots.get(c.name);
      if (!slot) continue;
      c.hp = slot.ref.hp;
      c.conditions = slot.ref.conditions;
    }
  }

  get round(): number {
    return this.encounter.round;
  }

  initiativeOrder(): string[] {
    return this.encounter.getInitiativeOrder().map((c) => c.name);
  }

  currentActorName(): string {
    return this.encounter.getCurrentTurn().name;
  }

  currentSlot(): GridSlot {
    return this.mustSlot(this.currentActorName());
  }

  nextTurn(): GridSlot {
    this.sync();
    const c = this.encounter.nextTurn();
    return this.mustSlot(c.name);
  }

  slot(id: string): GridSlot | undefined {
    return this.slots.get(id);
  }

  isDown(slot: GridSlot): boolean {
    return slot.ref instanceof Character ? slot.ref.hp <= 0 : slot.ref.isDown();
  }

  private isIncapacitated(slot: GridSlot): boolean {
    return slot.ref instanceof Character
      ? slot.ref.isIncapacitated()
      : slot.ref.hasCondition('Stunned') || slot.ref.hasCondition('Paralyzed');
  }

  outcome(): 'ongoing' | 'party-victory' | 'party-defeat' {
    const partyUp = this.party.consciousMembers().length > 0 || this.party.livingMembers().length > 0;
    const partyDowned = this.party.isWiped();
    const monstersUp = this.monsters.some((m) => !m.isDown());
    if (partyDowned) return 'party-defeat';
    if (!monstersUp && partyUp) return 'party-victory';
    return 'ongoing';
  }

  xpEarned(): number {
    return this.monsters.filter((m) => m.isDown()).reduce((sum, m) => sum + m.xp, 0);
  }

  /* ---------------------------------------------------------------------- */
  /*  Position                                                              */
  /* ---------------------------------------------------------------------- */

  posOf(id: string): Coord {
    return this.mustSlot(id).pos;
  }

  setPos(id: string, pos: Coord): void {
    this.mustSlot(id).pos = pos;
  }

  /** Living combatants whose square is within `feet` of `center` (Chebyshev). */
  combatantsInRadius(center: Coord, feet: number): GridSlot[] {
    return [...this.slots.values()].filter((s) => !this.isDown(s) && within(center, s.pos, feet));
  }

  enemiesOf(id: string): GridSlot[] {
    const me = this.mustSlot(id);
    return [...this.slots.values()].filter((s) => s.side !== me.side && !this.isDown(s));
  }

  alliesOf(id: string): GridSlot[] {
    const me = this.mustSlot(id);
    return [...this.slots.values()].filter(
      (s) => s.side === me.side && s.id !== id && !this.isDown(s),
    );
  }

  isAdjacent(aId: string, bId: string): boolean {
    return adjacent(this.posOf(aId), this.posOf(bId));
  }

  adjacentEnemies(id: string): GridSlot[] {
    const p = this.posOf(id);
    return this.enemiesOf(id).filter((e) => adjacent(p, e.pos));
  }

  /* ---------------------------------------------------------------------- */
  /*  Sight / reach / cover                                                 */
  /* ---------------------------------------------------------------------- */

  lineOfSightPos(a: Coord, b: Coord): boolean {
    return losPos(a, b, (c) => isWallAt(this.battlefield, c));
  }

  lineOfSight(aId: string, bId: string): boolean {
    return this.lineOfSightPos(this.posOf(aId), this.posOf(bId));
  }

  /** Within `rangeFeet` (Chebyshev) *and* with an unobstructed line — the range gate for attacks and spells. */
  canReach(fromId: string, toId: string, rangeFeet: number): boolean {
    const from = this.posOf(fromId);
    const to = this.posOf(toId);
    if (!within(from, to, Math.max(5, rangeFeet))) return false;
    return this.lineOfSightPos(from, to);
  }

  /** Cover the target has from the attacker, from board obstacles only (creatures do not grant cover here). */
  coverBetween(attackerId: string, targetId: string): 'none' | 'half' | 'three-quarters' {
    return coverBetweenPos(this.posOf(attackerId), this.posOf(targetId), (c) =>
      obstacleAt(this.battlefield, c),
    );
  }

  /** 5e flanking: a conscious ally of `attackerId` adjacent to the target on the directly opposite side. */
  flanked(targetId: string, attackerId: string): boolean {
    const target = this.posOf(targetId);
    const attacker = this.posOf(attackerId);
    if (!adjacent(target, attacker)) return false;
    return this.alliesOf(attackerId).some(
      (ally) => !this.isIncapacitated(ally) && flanking(target, attacker, ally.pos),
    );
  }

  zonesAt(c: Coord): Zone[] {
    return zonesAtBf(this.battlefield, c);
  }

  /* ---------------------------------------------------------------------- */
  /*  Movement                                                              */
  /* ---------------------------------------------------------------------- */

  /** A combatant's speed in feet (Character speed, reduced by conditions; monster walk speed). */
  moveBudgetFt(id: string): number {
    const ref = this.mustSlot(id).ref;
    if (ref instanceof Character) return ref.effectiveSpeed() ?? DEFAULT_SPEED_FT;
    return this.monsterSpeed(ref);
  }

  private moveOptsFor(moverId: string): MoveOpts {
    const bf = this.battlefield;
    const mover = this.mustSlot(moverId);
    const occupied = new Map<string, GridSlot>();
    for (const s of this.slots.values()) {
      if (s.id === moverId || this.isDown(s)) continue;
      occupied.set(`${s.pos.x},${s.pos.y}`, s);
    }
    return {
      bounds: { width: bf.width, height: bf.height },
      passable: (c) => {
        if (isWallAt(bf, c)) return false;
        const occ = occupied.get(`${c.x},${c.y}`);
        return !occ || occ.side === mover.side; // pass through allies, never through enemies
      },
      costAt: (c) => entryCostFt(bf, c),
      blockStop: (c) => occupied.has(`${c.x},${c.y}`),
    };
  }

  /** Every square `id` can reach this turn, keyed by `"x,y"`, each with cost and path. */
  reachableSquares(
    id: string,
    feetBudget = this.moveBudgetFt(id),
    opts?: { dashed?: boolean },
  ): Map<string, ReachEntry> {
    const budget = opts?.dashed ? feetBudget * 2 : feetBudget;
    return reachableFrom(this.posOf(id), budget, this.moveOptsFor(id));
  }

  /** Shortest path from `id` to `dest` (through allies / around walls), or null. */
  pathBetween(id: string, dest: Coord): Coord[] | null {
    return pathTo(this.posOf(id), dest, this.moveOptsFor(id));
  }

  /** AI helper: how far `id` gets toward `dest` this turn, clipped to budget and a legal stop. */
  stepToward(
    id: string,
    dest: Coord,
    feetBudget = this.moveBudgetFt(id),
  ): { path: Coord[]; end: Coord } {
    return stepTowardPos(this.posOf(id), dest, feetBudget, this.moveOptsFor(id));
  }

  /**
   * Walk `id` along `path` (first entry is its current square, last is the destination). Returns
   * the from/to squares and which enemies got an opportunity attack — an enemy that was adjacent to
   * the start square and is not adjacent to the destination, unless the mover Disengaged.
   */
  move(
    id: string,
    path: Coord[],
    opts?: { disengaged?: boolean },
  ): { from: Coord; to: Coord; provokedBy: string[] } {
    const slot = this.mustSlot(id);
    const from = slot.pos;
    const to = path.length > 0 ? path[path.length - 1] : from;

    const provokedBy =
      opts?.disengaged
        ? []
        : this.enemiesOf(id)
            .filter(
              (e) =>
                !this.isIncapacitated(e) && adjacent(e.pos, from) && !adjacent(e.pos, to),
            )
            .map((e) => e.id);

    slot.pos = to;
    return { from, to, provokedBy };
  }

  private monsterSpeed(mon: Monster): number {
    const walk = mon.block.speed?.walk;
    const n = walk ? parseInt(walk, 10) : DEFAULT_SPEED_FT;
    return Number.isFinite(n) ? n : DEFAULT_SPEED_FT;
  }

  private mustSlot(id: string): GridSlot {
    const s = this.slots.get(id);
    if (!s) throw new Error(`No combatant "${id}" in this encounter.`);
    return s;
  }
}

/** Chebyshev-feet distance between two combatants' squares. */
export function feetApart(enc: GridEncounter, aId: string, bId: string): number {
  return chebyshevFeet(enc.posOf(aId), enc.posOf(bId));
}
