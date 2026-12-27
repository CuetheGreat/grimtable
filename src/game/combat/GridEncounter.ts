/**
 * Coordinates a fight on a square grid: owns the party and the monsters, tracks each combatant's
 * `{x,y}` square, and drives turn order through the vendored `Encounter` (initiative, rounds,
 * HP-sync, outcome, skip-the-downed). On top of that it adds the positional surface — coordinates,
 * line of sight, cover, reachable squares, and pathfinding — all delegated to
 * {@link module:game/combat/grid}.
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
  columnBand,
  entryCostFt,
  heightAt,
  isWallAt,
  obstacleAt,
  zonesAt as zonesAtBf,
  type Battlefield,
  type Zone,
} from './battlefield';
import { HAZARD_DAMAGE_TYPE, HAZARDS, type HazardZone } from './hazards';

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
  /** The same for one PC, by name. */
  initiativeOf?: Record<string, number>;
  /** PCs roll initiative twice and keep the better (Opening Gambit). */
  initiativeAdvantage?: boolean;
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
            (options.initiativeAdvantage ? Math.max(rollDie(20), rollDie(20)) : rollDie(20)) +
            ref.abilityModifier('dex') +
            ((ref.feats ?? []).includes('Alert') ? ref.proficiencyBonus : 0) +
            (options.initiativeBonus ?? 0) +
            (options.initiativeOf?.[ref.name] ?? 0),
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

    // Shared with the archetype deployment bands — non-wall cells of the given columns, ordered
    // mid-row-outward.
    const columnSquares = (cols: number[]): Coord[] => columnBand(bf, cols);

    const claimed = new Set<string>();
    const footprintFree = (a: Coord, n: number): boolean => {
      for (let dy = 0; dy < n; dy++) for (let dx = 0; dx < n; dx++) {
        const c = { x: a.x + dx, y: a.y + dy };
        if (c.x >= bf.width || c.y >= bf.height || isWallAt(bf, c) || claimed.has(`${c.x},${c.y}`)) {
          return false;
        }
      }
      return true;
    };
    const claim = (a: Coord, n: number): void => {
      for (let dy = 0; dy < n; dy++) for (let dx = 0; dx < n; dx++) {
        claimed.add(`${a.x + dx},${a.y + dy}`);
      }
    };

    const place = (
      refs: Array<Character | Monster>,
      cols: number[],
      overrides?: Record<string, Coord>,
      band?: Coord[],
    ) => {
      // An archetype-supplied deployment band (already ordered mid-row-outward) overrides the
      // default column fill; widen/fallback geometry then keys off the band's own column span.
      const free = band && band.length > 0 ? band.map((c) => ({ ...c })) : columnSquares(cols);
      const spanCols =
        band && band.length > 0
          ? [Math.min(...band.map((c) => c.x)), Math.max(...band.map((c) => c.x))]
          : cols;
      // A little jitter so runs don't all open in an identical formation. `slice` returns a
      // copy, so shuffle the prefix and write it back over the live array the loop iterates.
      if (free.length > refs.length) {
        const k = Math.min(free.length, refs.length + 4);
        const head = rng.shuffle(free.slice(0, k));
        for (let i = 0; i < k; i++) free[i] = head[i];
      }
      for (const ref of refs) {
        const n = ref instanceof Monster ? ref.footprint : 1;
        const override = overrides?.[ref.name];
        if (override) {
          out.set(ref.name, override);
          claim(override, n);
          continue;
        }
        // Prefer any in-band cell whose n×n block is free; only widen the band once every listed
        // square is taken. Widen *toward the enemy* — `cols` is caller-ordered by side (party
        // ascending, monsters descending), so its endpoints give the direction even when an
        // archetype band replaced the actual squares.
        let spot: Coord | undefined = free.find((c) => footprintFree(c, n));
        const towardEnemy = cols[0] < cols[cols.length - 1] ? 1 : -1;
        if (!spot) {
          outer: for (const base of free) {
            for (let ex = 1; ex < 6; ex++) {
              const anchor = { x: base.x + towardEnemy * ex, y: base.y };
              if (footprintFree(anchor, n)) {
                spot = anchor;
                break outer;
              }
            }
          }
        }
        // Last-resort clamp onto the side's near edge.
        const nearCol = towardEnemy > 0 ? Math.min(...spanCols) : Math.max(...spanCols);
        spot ??= { x: Math.max(0, Math.min(nearCol, bf.width - n)), y: Math.max(0, bf.height - n) };
        out.set(ref.name, spot);
        claim(spot, n);
      }
    };

    // Party on the left edge; monsters `START_SEPARATION` columns further in (kept tight so the
    // fight joins fast — a wide gap hands the party free ranged rounds; see TUNING.GRID).
    const partyCols = [1, 2, 3];
    const sep = Math.max(2, TUNING.GRID.START_SEPARATION);
    const monsterCols = [partyCols[2] + sep, partyCols[1] + sep, partyCols[0] + sep].map((x) =>
      Math.min(x, bf.width - 2),
    );
    place(partyRefs, partyCols, partyStart, this.battlefield.startBands?.party);
    place(monsters, monsterCols, monsterStart, this.battlefield.startBands?.monsters);
    return out;
  }

  /* ---------------------------------------------------------------------- */
  /*  Turn order / sync — wraps the vendored Encounter                      */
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
  /*  Position — footprint-aware (Large = 2×2, Huge = 3×3, Gargantuan = 4×4) */
  /* ---------------------------------------------------------------------- */

  /** The anchor (top-left) square of a combatant's footprint. */
  posOf(id: string): Coord {
    return this.mustSlot(id).pos;
  }

  setPos(id: string, pos: Coord): void {
    this.mustSlot(id).pos = pos;
  }

  /** Squares per side this combatant occupies: 1 for PCs/allies, size-derived for monsters. */
  footprintOf(id: string): number {
    return this.footprintOfSlot(this.mustSlot(id));
  }

  private footprintOfSlot(slot: GridSlot): number {
    return slot.ref instanceof Monster ? slot.ref.footprint : 1;
  }

  /** Every square a combatant occupies. */
  cellsOf(id: string): Coord[] {
    return this.slotCells(this.mustSlot(id));
  }

  private slotCells(slot: GridSlot): Coord[] {
    const n = this.footprintOfSlot(slot);
    const out: Coord[] = [];
    for (let dy = 0; dy < n; dy++) for (let dx = 0; dx < n; dx++) {
      out.push({ x: slot.pos.x + dx, y: slot.pos.y + dy });
    }
    return out;
  }

  /** The ground an `n`-wide body stands on at `anchor`: the highest square under it. */
  groundAt(anchor: Coord, n = 1): number {
    let top = -Infinity;
    for (let dy = 0; dy < n; dy++) for (let dx = 0; dx < n; dx++) {
      top = Math.max(top, heightAt(this.battlefield, { x: anchor.x + dx, y: anchor.y + dy }));
    }
    return top;
  }

  /** The ground `id` is standing on, in 5-ft steps. */
  groundOf(id: string): number {
    const s = this.mustSlot(id);
    return this.groundAt(s.pos, this.footprintOfSlot(s));
  }

  /**
   * Steps between two bodies stacked on different ground. A creature is as tall as it is wide, so
   * a giant reaches a ledge a goblin can't.
   */
  heightGap(aGround: number, aTall: number, bGround: number, bTall: number): number {
    return Math.max(0, bGround - (aGround + aTall - 1), aGround - (bGround + bTall - 1));
  }

  private slotHeightGap(a: GridSlot, b: GridSlot): number {
    return this.heightGap(
      this.groundOf(a.id),
      this.footprintOfSlot(a),
      this.groundOf(b.id),
      this.footprintOfSlot(b),
    );
  }

  /** Feet of height between two combatants. */
  heightFeetBetween(aId: string, bId: string): number {
    return this.slotHeightGap(this.mustSlot(aId), this.mustSlot(bId)) * 5;
  }

  /** To-hit bonus `attackerId` gets for standing above `targetId`. */
  highGroundBonus(attackerId: string, targetId: string): number {
    return this.groundOf(attackerId) > this.groundOf(targetId) ? TUNING.GRID.HIGH_GROUND_TO_HIT : 0;
  }

  /** Whether `id` flies, so drops can't hurt it. */
  flies(id: string): boolean {
    const { ref } = this.mustSlot(id);
    return ref instanceof Monster && !!ref.block.speed?.fly;
  }

  /** Distance in squares between the nearest cells of `a` and `b`; height counts like width. */
  private cellGap(a: GridSlot, b: GridSlot): number {
    let min = Infinity;
    for (const ca of this.slotCells(a)) {
      for (const cb of this.slotCells(b)) {
        const d = Math.max(Math.abs(ca.x - cb.x), Math.abs(ca.y - cb.y));
        if (d < min) min = d;
      }
    }
    return Math.max(min, this.slotHeightGap(a, b));
  }

  /** The closest pair of occupied squares between two combatants — used for LoS / cover. */
  private nearestCells(a: GridSlot, b: GridSlot): [Coord, Coord] {
    let best: [Coord, Coord] = [a.pos, b.pos];
    let min = Infinity;
    for (const ca of this.slotCells(a)) {
      for (const cb of this.slotCells(b)) {
        const d = Math.max(Math.abs(ca.x - cb.x), Math.abs(ca.y - cb.y));
        if (d < min) {
          min = d;
          best = [ca, cb];
        }
      }
    }
    return best;
  }

  /** Distance in feet between two combatants (nearest footprint cells, or height if greater). */
  feetBetween(aId: string, bId: string): number {
    return this.cellGap(this.mustSlot(aId), this.mustSlot(bId)) * 5;
  }

  /** Every combatant id on the board, living or not — the enumeration the reaction resolver
   *  walks to find eligible reactors. */
  allCombatantIds(): string[] {
    return [...this.slots.values()].map((s) => s.id);
  }

  /** Living combatants any of whose squares are within `feet` of `center` (Chebyshev). */
  combatantsInRadius(center: Coord, feet: number): GridSlot[] {
    return [...this.slots.values()].filter(
      (s) => !this.isDown(s) && this.slotCells(s).some((c) => within(center, c, feet)),
    );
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
    return this.cellGap(this.mustSlot(aId), this.mustSlot(bId)) <= 1;
  }

  adjacentEnemies(id: string): GridSlot[] {
    const me = this.mustSlot(id);
    return this.enemiesOf(id).filter((e) => this.cellGap(me, e) <= 1);
  }

  /* ---------------------------------------------------------------------- */
  /*  Sight / reach / cover                                                 */
  /* ---------------------------------------------------------------------- */

  /**
   * Whether the ground at a square between `a` and `b` rises above a straight line from height
   * `ha` to height `hb`.
   */
  private risesAbove(a: Coord, b: Coord, ha: number, hb: number): (c: Coord) => boolean {
    const bf = this.battlefield;
    if (!bf.elevation) return () => false;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy || 1;
    return (c) => {
      const along = ((c.x - a.x) * dx + (c.y - a.y) * dy) / len2;
      const t = Math.max(0, Math.min(1, along));
      return heightAt(bf, c) > ha + (hb - ha) * t;
    };
  }

  /** Sight between two squares. Eye heights default to a person standing in each. */
  lineOfSightPos(
    a: Coord,
    b: Coord,
    eyeA = this.groundAt(a) + 1,
    eyeB = this.groundAt(b) + 1,
  ): boolean {
    const hill = this.risesAbove(a, b, eyeA, eyeB);
    return losPos(a, b, (c) => isWallAt(this.battlefield, c) || hill(c));
  }

  /** The top of a combatant: what it sees from, and the last of it to be hidden. */
  private eyeOf(id: string): number {
    return this.groundOf(id) + this.footprintOf(id);
  }

  /** Sight from one of `id`'s squares to someone who would stand at `c`. */
  sees(id: string, from: Coord, c: Coord): boolean {
    return this.lineOfSightPos(from, c, this.eyeOf(id));
  }

  lineOfSight(aId: string, bId: string): boolean {
    const [ca, cb] = this.nearestCells(this.mustSlot(aId), this.mustSlot(bId));
    return this.lineOfSightPos(ca, cb, this.eyeOf(aId), this.eyeOf(bId));
  }

  /** Within `rangeFeet` (nearest footprint cells) *and* with an unobstructed line. */
  canReach(fromId: string, toId: string, rangeFeet: number): boolean {
    if (this.feetBetween(fromId, toId) > Math.max(5, rangeFeet)) return false;
    return this.lineOfSight(fromId, toId);
  }

  /** Cover the target has from the attacker, from board obstacles only (creatures do not grant cover here). */
  coverBetween(attackerId: string, targetId: string): 'none' | 'half' | 'three-quarters' {
    const [ca, cb] = this.nearestCells(this.mustSlot(attackerId), this.mustSlot(targetId));
    // Ground that hides the target's feet but not its head is a low wall.
    const lip = this.risesAbove(ca, cb, this.eyeOf(attackerId), this.groundOf(targetId));
    return coverBetweenPos(ca, cb, (c) => {
      const o = obstacleAt(this.battlefield, c);
      return o === 'none' && lip(c) ? 'half' : o;
    });
  }

  /** 5e flanking: a conscious ally of `attackerId` adjacent to the target on the directly opposite side. */
  flanked(targetId: string, attackerId: string): boolean {
    const target = this.mustSlot(targetId);
    const attacker = this.mustSlot(attackerId);
    if (this.cellGap(target, attacker) > 1) return false;
    // Pivot BOTH the attacker-side and ally-side "opposite sides" tests on one consistent
    // target cell — the one nearest the attacker. The prior code took the ally-side target
    // cell from `nearestCells(target, ally)`, a *different* cell for a Large+ target, so the
    // opposite-sides check compared against the wrong reference and could misreport.
    const [tc, ac] = this.nearestCells(target, attacker);
    const nearestCellTo = (cells: Coord[], pivot: Coord): Coord =>
      cells.reduce((best, c) =>
        Math.max(Math.abs(c.x - pivot.x), Math.abs(c.y - pivot.y)) <
        Math.max(Math.abs(best.x - pivot.x), Math.abs(best.y - pivot.y))
          ? c
          : best,
      );
    return this.alliesOf(attackerId).some((ally) => {
      if (this.isIncapacitated(ally) || this.cellGap(target, ally) > 1) return false;
      const alc = nearestCellTo(this.slotCells(ally), tc);
      return flanking(tc, ac, alc);
    });
  }

  zonesAt(c: Coord): Zone[] {
    return zonesAtBf(this.battlefield, c);
  }

  /* ---------------------------------------------------------------------- */
  /*  Movement                                                              */
  /* ---------------------------------------------------------------------- */

  /** A combatant's speed in feet (Character speed, reduced by conditions; a monster's faster of walking and flying). */
  moveBudgetFt(id: string): number {
    const ref = this.mustSlot(id).ref;
    if (ref instanceof Character) return ref.effectiveSpeed() ?? DEFAULT_SPEED_FT;
    return this.monsterSpeed(ref);
  }

  /** Feet `id` spends stepping between two neighbouring squares. */
  stepCost(id: string): MoveOpts['costAt'] {
    return this.moveOptsFor(id).costAt;
  }

  private moveOptsFor(moverId: string): MoveOpts {
    const bf = this.battlefield;
    const mover = this.mustSlot(moverId);
    const n = this.footprintOfSlot(mover);
    const sureFooted =
      !bf.elevation ||
      this.flies(moverId) ||
      (mover.ref instanceof Monster && !!mover.ref.block.speed?.climb);
    // Climbing costs an extra foot per foot, up or down; one step down is just a hop.
    const climbFt = (a: Coord, from: Coord): number => {
      if (sureFooted) return 0;
      const up = this.groundAt(a, n) - this.groundAt(from, n);
      return up >= -TUNING.GRID.SAFE_DROP ? Math.max(0, up) * 5 : -up * 5;
    };
    // Every square any other living combatant sits on, mapped to that combatant.
    const occupied = new Map<string, GridSlot>();
    for (const s of this.slots.values()) {
      if (s.id === moverId || this.isDown(s)) continue;
      for (const c of this.slotCells(s)) occupied.set(`${c.x},${c.y}`, s);
    }
    // Every square of the mover's n×n footprint anchored at `a`.
    const footprint = (a: Coord): Coord[] => {
      const cells: Coord[] = [];
      for (let dy = 0; dy < n; dy++) for (let dx = 0; dx < n; dx++) {
        cells.push({ x: a.x + dx, y: a.y + dy });
      }
      return cells;
    };
    // Boards are only guaranteed a 2-wide way through, so a Huge or bigger creature squeezes:
    // the 2x2 at its middle has to fit, and each square costs double while the rest does not.
    const core = Math.max(0, Math.ceil(n / 2) - 1);
    const inCore = (a: Coord, c: Coord): boolean =>
      n < 3 || [c.x - a.x, c.y - a.y].every((d) => d === core || d === core + 1);
    return {
      // Shrink the anchor's legal range so the whole footprint stays on the board.
      bounds: { width: bf.width - (n - 1), height: bf.height - (n - 1) },
      passable: (a) =>
        footprint(a).every((c) => {
          if (isWallAt(bf, c)) return !inCore(a, c);
          const occ = occupied.get(`${c.x},${c.y}`);
          return !occ || occ.side === mover.side; // pass through allies, never through enemies
        }),
      costAt: (a, from) =>
        entryCostFt(bf, a) * (n >= 3 && footprint(a).some((c) => isWallAt(bf, c)) ? 2 : 1) +
        climbFt(a, from),
      blockStop: (a) => footprint(a).some((c) => occupied.has(`${c.x},${c.y}`)),
      avoid: (a) => this.inHarm(moverId, a),
      heightGap: (a, dest) => {
        const there = occupied.get(`${dest.x},${dest.y}`);
        return this.heightGap(
          this.groundAt(a, n),
          n,
          there ? this.groundOf(there.id) : this.groundAt(dest),
          there ? this.footprintOfSlot(there) : 1,
        );
      },
    };
  }

  /** Whether monster `id` standing at `anchor` would be in a hazard that can hurt it. */
  inHarm(id: string, anchor: Coord): boolean {
    const { ref } = this.mustSlot(id);
    if (!(ref instanceof Monster) || !this.battlefield.hazards?.length) return false;
    const n = ref.footprint;
    return this.battlefield.hazards.some(({ kind, squares }) => {
      const { damageByAct, save } = HAZARDS[kind];
      const harmful =
        (damageByAct && ref.damageMultiplier(HAZARD_DAMAGE_TYPE[kind]) > 0) ||
        (save && !ref.conditionImmunities().includes(save.onFail.toLowerCase()));
      return (
        harmful &&
        squares.some(
          (s) => s.x >= anchor.x && s.x < anchor.x + n && s.y >= anchor.y && s.y < anchor.y + n,
        )
      );
    });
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
    return stepTowardPos(
      this.posOf(id),
      dest,
      feetBudget,
      this.moveOptsFor(id),
      this.footprintOf(id),
    );
  }

  /**
   * Which enemies' reach the mover *exits* at each step of `path` — an opportunity attack —
   * computed without moving anyone. `path[0]` is the mover's current square; one entry is
   * returned per subsequent square, in order. `threatCellsOf` gives an enemy's reach in squares
   * (1 = 5 ft; a Reach weapon / 10-ft monster passes 2), defaulting to 1. When `disengaged`,
   * every entry's `provokedBy` is empty. `move()` walks over exactly this; the overlay reads it
   * for a hypothetical path via the `combatView()` DTO.
   */
  provokedAlong(
    id: string,
    path: Coord[],
    opts?: { disengaged?: boolean; threatCellsOf?: (enemyId: string) => number },
  ): Array<{ sq: Coord; provokedBy: string[] }> {
    const n = this.footprintOfSlot(this.mustSlot(id));

    // Least Chebyshev between an enemy's cells and the mover's n×n footprint at a given anchor.
    const gapToFootprint = (e: GridSlot, anchor: Coord): number => {
      let min = Infinity;
      for (const ec of this.slotCells(e)) {
        for (let dy = 0; dy < n; dy++) for (let dx = 0; dx < n; dx++) {
          const d = Math.max(Math.abs(ec.x - (anchor.x + dx)), Math.abs(ec.y - (anchor.y + dy)));
          if (d < min) min = d;
        }
      }
      const up = this.heightGap(this.groundAt(anchor, n), n, this.groundOf(e.id), this.footprintOfSlot(e));
      return Math.max(min, up);
    };
    const threatOf = (e: GridSlot) => Math.max(1, opts?.threatCellsOf?.(e.id) ?? 1);
    const foes = this.enemiesOf(id).filter((e) => !this.isIncapacitated(e));

    const out: Array<{ sq: Coord; provokedBy: string[] }> = [];
    for (let i = 1; i < path.length; i++) {
      const prev = path[i - 1];
      const cur = path[i];
      const provokedBy = opts?.disengaged
        ? []
        : foes
            .filter((e) => {
              const t = threatOf(e);
              return gapToFootprint(e, prev) <= t && gapToFootprint(e, cur) > t;
            })
            .map((e) => e.id);
      out.push({ sq: cur, provokedBy });
    }
    return out;
  }

  /**
   * Walk `id` along `path` (first entry is its current square, last is the destination). Returns
   * the from/to squares plus `entered` — one entry per square stepped into, in order, each tagged
   * with the enemies whose reach the mover exits *at that step* (an opportunity attack), unless
   * the mover Disengaged. The provoke tagging is {@link provokedAlong}; the caller resolves
   * hazards and opportunity attacks per entry so the two interleave square by square.
   * `threatCellsOf` gives an enemy's reach in squares (1 = 5 ft; a Reach weapon passes 2).
   */
  move(
    id: string,
    path: Coord[],
    opts?: {
      disengaged?: boolean;
      threatCellsOf?: (enemyId: string) => number;
      /**
       * Called as the mover commits each square, in order, with that square's opportunity-attack
       * provokers. Return `'stop'` to halt the walk here (a hazard downed the mover, combat
       * ended); the mover's position is left on the last square entered.
       */
      onEnterSquare?: (sq: Coord, provokedBy: string[]) => 'stop' | void;
    },
  ): { from: Coord; to: Coord; entered: Array<{ sq: Coord; provokedBy: string[] }> } {
    const slot = this.mustSlot(id);
    const from = slot.pos;
    const steps = this.provokedAlong(id, path, {
      disengaged: opts?.disengaged,
      threatCellsOf: opts?.threatCellsOf,
    });

    const entered: Array<{ sq: Coord; provokedBy: string[] }> = [];
    let landed = from;
    for (const { sq, provokedBy } of steps) {
      slot.pos = sq;
      landed = sq;
      entered.push({ sq, provokedBy });
      if (opts?.onEnterSquare?.(sq, provokedBy) === 'stop') break;
    }

    return { from, to: landed, entered };
  }

  /** The hazard region covering `c`, or null. Read by the turn loop for on-enter / turn-start effects. */
  hazardAt(c: Coord): HazardZone | null {
    for (const z of this.battlefield.hazards ?? [])
      if (z.squares.some((s) => s.x === c.x && s.y === c.y)) return z;
    return null;
  }

  private monsterSpeed(mon: Monster): number {
    const { walk, fly } = mon.block.speed ?? {};
    const feet = [walk, fly].map((s) => parseInt(s ?? '', 10)).filter(Number.isFinite);
    return (feet.length ? Math.max(...feet) : DEFAULT_SPEED_FT) + (mon.affix?.speedBonus ?? 0);
  }

  private mustSlot(id: string): GridSlot {
    const s = this.slots.get(id);
    if (!s) throw new Error(`No combatant "${id}" in this encounter.`);
    return s;
  }
}
