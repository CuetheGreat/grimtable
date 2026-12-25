/**
 * Pure square-grid geometry for combat: coordinates, Chebyshev distance in feet, line of sight,
 * cover, area-of-effect templates, and movement (reachable set / pathfinding). Nothing here knows
 * about `Encounter`, `Character`, or `Monster` — {@link GridEncounter} wires these primitives to
 * live combatants. The board is a fixed grid of 5-ft squares; every orthogonal or diagonal step is
 * 5 ft (plain Chebyshev), and difficult terrain doubles the entry cost of a square.
 *
 * @module game/combat/grid
 */

export interface Coord {
  x: number;
  y: number;
}

/** Stable string key for a coordinate — use for `Set`/`Map` membership. */
export const ckey = (c: Coord): string => `${c.x},${c.y}`;

export function coordEq(a: Coord, b: Coord): boolean {
  return a.x === b.x && a.y === b.y;
}

/* -------------------------------------------------------------------------- */
/*  Distance                                                                  */
/* -------------------------------------------------------------------------- */

/** Chebyshev distance in squares (diagonals count as one). */
export function chebyshev(a: Coord, b: Coord): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

/** Chebyshev distance in feet (5 ft per square). */
export function chebyshevFeet(a: Coord, b: Coord): number {
  return chebyshev(a, b) * 5;
}

/** Whether `b` is within `rangeFeet` of `a` (geometry only — see {@link GridEncounter.canReach} for LoS). */
export function within(a: Coord, b: Coord, rangeFeet: number): boolean {
  return chebyshevFeet(a, b) <= rangeFeet;
}

/** Orthogonally or diagonally adjacent (5 ft). */
export function adjacent(a: Coord, b: Coord): boolean {
  return !coordEq(a, b) && chebyshev(a, b) === 1;
}

/** The (up to) eight squares surrounding `c`. Does not bounds-check. */
export function neighbors8(c: Coord): Coord[] {
  const out: Coord[] = [];
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx !== 0 || dy !== 0) out.push({ x: c.x + dx, y: c.y + dy });
    }
  }
  return out;
}

export function inBounds(c: Coord, bounds: { width: number; height: number }): boolean {
  return c.x >= 0 && c.y >= 0 && c.x < bounds.width && c.y < bounds.height;
}

/* -------------------------------------------------------------------------- */
/*  Line of sight                                                             */
/* -------------------------------------------------------------------------- */

/**
 * Every square a straight line between the centres of `a` and `b` passes through, endpoints
 * included. On an exact diagonal through a lattice corner the line is treated as passing (a single
 * diagonal step), which is the lenient VTT convention.
 */
export function losCells(a: Coord, b: Coord): Coord[] {
  const cells: Coord[] = [{ x: a.x, y: a.y }];
  const dx = Math.abs(b.x - a.x);
  const dy = Math.abs(b.y - a.y);
  const sx = a.x < b.x ? 1 : -1;
  const sy = a.y < b.y ? 1 : -1;
  let x = a.x;
  let y = a.y;
  let ix = 0;
  let iy = 0;
  while (ix < dx || iy < dy) {
    // Compare (0.5 + ix) / dx against (0.5 + iy) / dy via cross-multiplication.
    const tx = (1 + 2 * ix) * dy;
    const ty = (1 + 2 * iy) * dx;
    if (tx === ty) {
      x += sx;
      y += sy;
      ix++;
      iy++;
    } else if (tx < ty) {
      x += sx;
      ix++;
    } else {
      y += sy;
      iy++;
    }
    cells.push({ x, y });
  }
  return cells;
}

/** True when no square strictly between `a` and `b` blocks sight. */
export function lineOfSight(a: Coord, b: Coord, isWall: (c: Coord) => boolean): boolean {
  const cells = losCells(a, b);
  for (let i = 1; i < cells.length - 1; i++) {
    if (isWall(cells[i])) return false;
  }
  return true;
}

/* -------------------------------------------------------------------------- */
/*  Cover                                                                     */
/* -------------------------------------------------------------------------- */

export type Obstacle = 'none' | 'half' | 'full';

/** Distinct grid squares the segment between two corner points passes through. */
function cellsOnCornerSegment(px: number, py: number, qx: number, qy: number): Coord[] {
  const steps = Math.max(1, Math.ceil(Math.hypot(qx - px, qy - py) * 4));
  const seen = new Set<string>();
  const out: Coord[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const cx = Math.floor(px + (qx - px) * t);
    const cy = Math.floor(py + (qy - py) * t);
    const k = `${cx},${cy}`;
    if (!seen.has(k)) {
      seen.add(k);
      out.push({ x: cx, y: cy });
    }
  }
  return out;
}

const COVER_RANK = { none: 0, half: 1, 'three-quarters': 2 } as const;

/**
 * 5e corner rule: from whichever corner of the attacker's square gives the best view, trace to all
 * four corners of the target's square. No lines blocked → no cover; one or two → half; three or
 * four → three-quarters. `full` obstacles (walls) count as blocking; total cover is handled
 * upstream by {@link lineOfSight}.
 */
export function coverBetween(
  a: Coord,
  b: Coord,
  obstacleAt: (c: Coord) => Obstacle,
): 'none' | 'half' | 'three-quarters' {
  const corners = (c: Coord): Array<[number, number]> => [
    [c.x, c.y],
    [c.x + 1, c.y],
    [c.x, c.y + 1],
    [c.x + 1, c.y + 1],
  ];
  let best: 'none' | 'half' | 'three-quarters' = 'three-quarters';
  for (const [ax, ay] of corners(a)) {
    let blocked = 0;
    for (const [tx, ty] of corners(b)) {
      const cells = cellsOnCornerSegment(ax, ay, tx, ty);
      const hit = cells.some((c) => {
        if ((c.x === a.x && c.y === a.y) || (c.x === b.x && c.y === b.y)) return false;
        return obstacleAt(c) !== 'none';
      });
      if (hit) blocked++;
    }
    const cover: 'none' | 'half' | 'three-quarters' =
      blocked === 0 ? 'none' : blocked <= 2 ? 'half' : 'three-quarters';
    if (COVER_RANK[cover] < COVER_RANK[best]) best = cover;
    if (best === 'none') break;
  }
  return best;
}

/* -------------------------------------------------------------------------- */
/*  Area-of-effect templates                                                  */
/* -------------------------------------------------------------------------- */

export type Template =
  | { shape: 'sphere' | 'emanation' | 'cylinder'; radiusFt: number }
  | { shape: 'cube'; sizeFt: number }
  | { shape: 'cone'; lengthFt: number }
  | { shape: 'line'; lengthFt: number; widthFt?: number };

/** Snap an arbitrary offset to the nearest of the 8 grid directions. `{0,0}` when there is none. */
export function snapDir8(dx: number, dy: number): { x: number; y: number } {
  if (dx === 0 && dy === 0) return { x: 0, y: 0 };
  const ang = Math.atan2(dy, dx); // screen space: +y is down
  const oct = Math.round(ang / (Math.PI / 4)) & 7;
  return [
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 0, y: 1 },
    { x: -1, y: 1 },
    { x: -1, y: 0 },
    { x: -1, y: -1 },
    { x: 0, y: -1 },
    { x: 1, y: -1 },
  ][oct];
}

/**
 * The squares an AoE template covers. `origin` is the point of origin; `aim` gives the direction
 * for cones, lines and emanating cubes (ignored for spheres and target-placed cubes, where
 * `aim === origin`). Cone / line / cube directions are snapped to the 8 grid axes so the covered
 * zone is the same shape regardless of the exact aim point. Results are clamped to `bounds` and
 * de-duplicated; `origin` itself is not included for cones / lines / emanating cubes.
 */
export function templateSquares(
  t: Template,
  origin: Coord,
  aim: Coord,
  bounds: { width: number; height: number },
): Coord[] {
  const out: Coord[] = [];
  const push = (x: number, y: number) => {
    const c = { x, y };
    if (inBounds(c, bounds)) out.push(c);
  };
  const dir = snapDir8(aim.x - origin.x, aim.y - origin.y);

  if (t.shape === 'sphere' || t.shape === 'emanation' || t.shape === 'cylinder') {
    const r = Math.floor(t.radiusFt / 5);
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) <= r) push(origin.x + dx, origin.y + dy);
      }
    }
  } else if (t.shape === 'cube') {
    const s = Math.max(1, Math.round(t.sizeFt / 5));
    if (dir.x === 0 && dir.y === 0) {
      // Placed cube (Faerie Fire, Hypnotic Pattern): centred on the target point.
      const half = Math.floor(s / 2);
      for (let dy = 0; dy < s; dy++) for (let dx = 0; dx < s; dx++) push(origin.x - half + dx, origin.y - half + dy);
    } else if (dir.x !== 0 && dir.y !== 0) {
      // Emanating cube, diagonal: an s×s block in that quadrant, near corner touching the caster.
      for (let i = 1; i <= s; i++) for (let j = 1; j <= s; j++) push(origin.x + dir.x * i, origin.y + dir.y * j);
    } else {
      // Emanating cube (Thunderwave), cardinal: s deep, s wide, centred on the perpendicular axis.
      const half = Math.floor(s / 2);
      for (let dep = 1; dep <= s; dep++) {
        for (let w = -half; w <= s - 1 - half; w++) {
          push(origin.x + dir.x * dep + (dir.x === 0 ? w : 0), origin.y + dir.y * dep + (dir.y === 0 ? w : 0));
        }
      }
    }
  } else if (t.shape === 'cone' || t.shape === 'line') {
    // Walk outward from the origin one square at a time along the snapped axis — diagonals count
    // as 5 ft, exactly like `chebyshevFeet` / movement, so a 100-ft line spans 20 squares on
    // every axis, not ~14 on the diagonals. `perp` is the sideways unit for this axis.
    if (dir.x !== 0 || dir.y !== 0) {
      const perp = { x: -dir.y, y: dir.x };
      const steps = Math.max(1, Math.round(t.lengthFt / 5));
      const lineHalf = t.shape === 'line' ? Math.floor((t.widthFt ?? 5) / 5 / 2) : 0;
      for (let i = 1; i <= steps; i++) {
        // Cone: 5e width at distance i·5 ft equals that distance, so the half-width is i·5/2 ft.
        const half = t.shape === 'cone' ? Math.floor(i / 2) : lineHalf;
        const cx = origin.x + dir.x * i;
        const cy = origin.y + dir.y * i;
        for (let w = -half; w <= half; w++) push(cx + perp.x * w, cy + perp.y * w);
        // Diagonal rows only meet at their corners, so fill the squares between this one and the
        // next or a creature can stand inside the cone untouched.
        if (t.shape === 'cone' && dir.x !== 0 && dir.y !== 0 && i < steps) {
          const widest = 2 * Math.floor((i + 1) / 2) - 1;
          for (let d = -widest; d <= widest; d += 2) {
            push(origin.x + (dir.x * (2 * i + 1 + d)) / 2, origin.y + (dir.y * (2 * i + 1 - d)) / 2);
          }
        }
      }
    }
  }

  const seen = new Set<string>();
  return out.filter((c) => {
    const k = ckey(c);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/* -------------------------------------------------------------------------- */
/*  Movement                                                                  */
/* -------------------------------------------------------------------------- */

export interface MoveOpts {
  bounds: { width: number; height: number };
  /** Can a mover pass *through* this square? Walls false; enemy-occupied false; ally-occupied true. */
  passable: (c: Coord) => boolean;
  /** Feet spent to enter this square (5 open, 10 difficult terrain) from the one before it. */
  costAt: (c: Coord, from: Coord) => number;
  /** Squares a mover may not *end* on (any occupied square). */
  blockStop: (c: Coord) => boolean;
  /** Squares of height between a mover standing at `a` and whatever is at `dest`. */
  heightGap?: (a: Coord, dest: Coord) => number;
  /** Squares {@link stepToward} goes round when it can. Never changes what a move costs. */
  avoid?: (c: Coord) => boolean;
}

/** Extra feet a mover will walk to keep out of one avoided square. */
const DETOUR_FT = 10;

export interface ReachEntry {
  pos: Coord;
  costFt: number;
  path: Coord[];
}

function popMin<T extends { cost: number }>(pq: T[]): T {
  let mi = 0;
  for (let i = 1; i < pq.length; i++) if (pq[i].cost < pq[mi].cost) mi = i;
  return pq.splice(mi, 1)[0];
}

/**
 * Every square reachable from `start` within `budgetFt`, keyed by {@link ckey}, each with the
 * cheapest cost and a path (including `start`). Squares failing `blockStop` are traversed but not
 * returned. Dijkstra — uniform-cost until difficult terrain is present.
 */
export function reachable(start: Coord, budgetFt: number, opts: MoveOpts): Map<string, ReachEntry> {
  const startKey = ckey(start);
  const best = new Map<string, number>([[startKey, 0]]);
  const result = new Map<string, ReachEntry>();
  const pq: Array<{ c: Coord; cost: number; path: Coord[] }> = [{ c: start, cost: 0, path: [start] }];
  while (pq.length) {
    const cur = popMin(pq);
    const curKey = ckey(cur.c);
    if (cur.cost > (best.get(curKey) ?? Infinity)) continue;
    if (curKey !== startKey && !opts.blockStop(cur.c)) {
      result.set(curKey, { pos: cur.c, costFt: cur.cost, path: cur.path });
    }
    for (const nb of neighbors8(cur.c)) {
      if (!inBounds(nb, opts.bounds) || !opts.passable(nb)) continue;
      const nc = cur.cost + opts.costAt(nb, cur.c);
      if (nc > budgetFt) continue;
      const nbKey = ckey(nb);
      if (nc < (best.get(nbKey) ?? Infinity)) {
        best.set(nbKey, nc);
        pq.push({ c: nb, cost: nc, path: [...cur.path, nb] });
      }
    }
  }
  return result;
}

/**
 * Cheapest path from `start` to `dest` (inclusive of both), or `null` if unreachable. `dest` need
 * not be `passable` (an AI may path toward an occupied enemy square); every intermediate square
 * must be. `blockStop` is not consulted — the caller decides whether the endpoint is a legal stop.
 */
export function pathTo(start: Coord, dest: Coord, opts: MoveOpts): Coord[] | null {
  const startKey = ckey(start);
  const destKey = ckey(dest);
  if (startKey === destKey) return [start];
  const best = new Map<string, number>([[startKey, 0]]);
  const prev = new Map<string, Coord>();
  const pq: Array<{ c: Coord; cost: number }> = [{ c: start, cost: 0 }];
  while (pq.length) {
    const cur = popMin(pq);
    if (ckey(cur.c) === destKey) break;
    if (cur.cost > (best.get(ckey(cur.c)) ?? Infinity)) continue;
    for (const nb of neighbors8(cur.c)) {
      if (!inBounds(nb, opts.bounds)) continue;
      const nbKey = ckey(nb);
      if (nbKey !== destKey && !opts.passable(nb)) continue;
      const nc = cur.cost + opts.costAt(nb, cur.c);
      if (nc < (best.get(nbKey) ?? Infinity)) {
        best.set(nbKey, nc);
        prev.set(nbKey, cur.c);
        pq.push({ c: nb, cost: nc });
      }
    }
  }
  if (!prev.has(destKey)) return null;
  const path: Coord[] = [dest];
  let k = destKey;
  while (k !== startKey) {
    const p = prev.get(k);
    if (!p) return null;
    path.unshift(p);
    k = ckey(p);
  }
  return path;
}

/** Feet spent walking `path` (the cost of entering every square after the first). */
export function pathCostFt(path: Coord[], costAt: MoveOpts['costAt']): number {
  let cost = 0;
  for (let i = 1; i < path.length; i++) cost += costAt(path[i], path[i - 1]);
  return cost;
}

/**
 * AI helper: the path a mover can actually walk this turn heading toward `dest`, clipped to
 * `budgetFt` and ending on a legal square. If `dest` is unenterable, aims for the cheapest square
 * to walk to from which a mover `size` squares wide touches it; if every one of those is cut off,
 * for the reachable square closest to it. Squares to `avoid` are crossed only when the way round is
 * more than {@link DETOUR_FT} longer for each, and stopped on only when nothing else will do.
 * Returns `{ path: [start], end: start }` when no progress is possible.
 */
export function stepToward(
  start: Coord,
  dest: Coord,
  budgetFt: number,
  opts: MoveOpts,
  size = 1,
): { path: Coord[]; end: Coord } {
  const stall = { path: [start], end: start };
  const avoid = opts.avoid ?? (() => false);
  const wary: MoveOpts = {
    ...opts,
    costAt: (c, from) => opts.costAt(c, from) + (avoid(c) ? DETOUR_FT : 0),
  };
  let full: Coord[] | null;
  if (!inBounds(dest, opts.bounds) || !opts.passable(dest) || opts.blockStop(dest)) {
    const gap = (a: Coord) =>
      Math.max(
        a.x - dest.x,
        dest.x - (a.x + size - 1),
        a.y - dest.y,
        dest.y - (a.y + size - 1),
        opts.heightGap?.(a, dest) ?? 0,
      );
    // Standing in a hazard is worth it only when no safe square is in reach this turn.
    const price = (r: ReachEntry) => (avoid(r.pos) ? Math.max(r.costFt, budgetFt + 1) : r.costFt);
    const options = [...reachable(start, Infinity, wary).values()].filter(
      (r) => gap(r.pos) < gap(start),
    );
    options.sort((p, q) => Math.max(1, gap(p.pos)) - Math.max(1, gap(q.pos)) || price(p) - price(q));
    full = options[0]?.path ?? null;
  } else {
    full = pathTo(start, dest, wary);
  }
  if (!full || full.length < 2) return stall;
  let cost = 0;
  let lastLegal = 0;
  let lastSafe = 0;
  for (let i = 1; i < full.length; i++) {
    cost += opts.costAt(full[i], full[i - 1]);
    if (cost > budgetFt) break;
    if (opts.blockStop(full[i])) continue;
    lastLegal = i;
    if (!avoid(full[i])) lastSafe = i;
  }
  // Cut short on the way: wait at the edge of a hazard, unless the next step has to be into it.
  if (lastLegal < full.length - 1 && lastSafe > 0) lastLegal = lastSafe;
  if (lastLegal === 0) return stall;
  const clipped = full.slice(0, lastLegal + 1);
  return { path: clipped, end: clipped[clipped.length - 1] };
}

/* -------------------------------------------------------------------------- */
/*  Flanking                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * 5e optional flanking rule: `attacker` and `ally` are both adjacent to `target` and on directly
 * opposite sides of it (straight or diagonal).
 */
export function flanking(target: Coord, attacker: Coord, ally: Coord): boolean {
  if (!adjacent(target, attacker) || !adjacent(target, ally)) return false;
  const ax = Math.sign(attacker.x - target.x);
  const ay = Math.sign(attacker.y - target.y);
  const bx = Math.sign(ally.x - target.x);
  const by = Math.sign(ally.y - target.y);
  return ax === -bx && ay === -by && (ax !== 0 || ay !== 0);
}
