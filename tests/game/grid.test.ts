import { describe, test, expect } from 'vitest';
import {
  adjacent,
  chebyshev,
  chebyshevFeet,
  ckey,
  coverBetween,
  flanking,
  lineOfSight,
  losCells,
  neighbors8,
  pathTo,
  reachable,
  stepToward,
  templateSquares,
  within,
  type Coord,
  type MoveOpts,
  type Obstacle,
} from '../../src/game/combat/grid';

const BOUNDS = { width: 20, height: 14 };

/** Open board with an optional wall set and difficult-terrain set (keys). */
function moveOpts(over: Partial<MoveOpts> = {}): MoveOpts {
  return {
    bounds: BOUNDS,
    passable: () => true,
    costAt: () => 5,
    blockStop: () => false,
    ...over,
  };
}

describe('distance', () => {
  test('chebyshev treats diagonals as one step', () => {
    expect(chebyshev({ x: 0, y: 0 }, { x: 3, y: 3 })).toBe(3);
    expect(chebyshev({ x: 0, y: 0 }, { x: 3, y: 1 })).toBe(3);
    expect(chebyshevFeet({ x: 2, y: 2 }, { x: 4, y: 2 })).toBe(10);
  });

  test('within compares Chebyshev feet against a range', () => {
    expect(within({ x: 0, y: 0 }, { x: 6, y: 0 }, 30)).toBe(true); // 30 ft exactly
    expect(within({ x: 0, y: 0 }, { x: 7, y: 0 }, 30)).toBe(false); // 35 ft
  });

  test('adjacent is the eight surrounding squares only', () => {
    expect(adjacent({ x: 5, y: 5 }, { x: 6, y: 6 })).toBe(true);
    expect(adjacent({ x: 5, y: 5 }, { x: 5, y: 5 })).toBe(false);
    expect(adjacent({ x: 5, y: 5 }, { x: 7, y: 5 })).toBe(false);
    expect(neighbors8({ x: 0, y: 0 })).toHaveLength(8);
  });
});

describe('line of sight', () => {
  test('clear across open ground', () => {
    expect(lineOfSight({ x: 0, y: 5 }, { x: 10, y: 5 }, () => false)).toBe(true);
  });

  test('a wall column on the straight line blocks it', () => {
    const wall = new Set(['5,5']);
    expect(lineOfSight({ x: 0, y: 5 }, { x: 10, y: 5 }, (c) => wall.has(ckey(c)))).toBe(false);
  });

  test('sight bends around a wall that is off the direct line', () => {
    const wall = new Set(['5,5']);
    // shift the far endpoint one row down — the straight segment now misses (5,5)
    expect(lineOfSight({ x: 0, y: 5 }, { x: 10, y: 7 }, (c) => wall.has(ckey(c)))).toBe(true);
  });

  test('endpoints never block their own line', () => {
    const wall = new Set(['10,5']);
    expect(lineOfSight({ x: 0, y: 5 }, { x: 10, y: 5 }, (c) => wall.has(ckey(c)))).toBe(true);
    expect(losCells({ x: 0, y: 0 }, { x: 3, y: 3 })).toEqual([
      { x: 0, y: 0 },
      { x: 1, y: 1 },
      { x: 2, y: 2 },
      { x: 3, y: 3 },
    ]);
  });
});

describe('cover', () => {
  const pillarAt = (keys: string[]): ((c: Coord) => Obstacle) => {
    const set = new Set(keys);
    return (c) => (set.has(ckey(c)) ? 'half' : 'none');
  };

  test('no obstacle between attacker and target → no cover', () => {
    expect(coverBetween({ x: 0, y: 5 }, { x: 10, y: 5 }, () => 'none')).toBe('none');
  });

  test('a single pillar dead centre grants half cover', () => {
    expect(coverBetween({ x: 0, y: 5 }, { x: 10, y: 5 }, pillarAt(['5,5']))).toBe('half');
  });

  test('a two-square wall stub across the sightline grants three-quarters', () => {
    expect(coverBetween({ x: 0, y: 5 }, { x: 4, y: 5 }, pillarAt(['2,4', '2,5', '2,6']))).toBe(
      'three-quarters',
    );
  });
});

describe('templates', () => {
  test('sphere radius 20 ft is a 9x9 block of squares (81)', () => {
    const sq = templateSquares({ shape: 'sphere', radiusFt: 20 }, { x: 10, y: 7 }, { x: 10, y: 7 }, BOUNDS);
    expect(sq).toHaveLength(81);
    expect(sq).toContainEqual({ x: 10, y: 7 });
    expect(sq).toContainEqual({ x: 6, y: 3 });
    expect(sq).not.toContainEqual({ x: 5, y: 7 });
  });

  test('sphere is clipped to the board', () => {
    const sq = templateSquares({ shape: 'sphere', radiusFt: 20 }, { x: 0, y: 0 }, { x: 0, y: 0 }, BOUNDS);
    expect(sq.every((c) => c.x >= 0 && c.y >= 0)).toBe(true);
    expect(sq).toHaveLength(25); // 5x5 quarter of the 9x9
  });

  test('a diagonal cone has no holes: nobody inside it is missed', () => {
    const o = { x: 1, y: 1 };
    const sq = templateSquares({ shape: 'cone', lengthFt: 45 }, o, { x: 5, y: 5 }, BOUNDS);
    const hit = new Set(sq.map(ckey));
    const holes = Array.from({ length: BOUNDS.width * BOUNDS.height }, (_, i) => ({
      x: i % BOUNDS.width,
      y: Math.floor(i / BOUNDS.width),
    })).filter(
      (c) =>
        !hit.has(ckey(c)) &&
        [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([x, y]) => hit.has(ckey({ x: c.x + x, y: c.y + y }))),
    );
    expect(holes).toEqual([]);
    expect(hit.has(ckey({ x: 2, y: 3 }))).toBe(true);
  });

  test('a 15-ft cone aimed east widens with distance and excludes the origin', () => {
    const sq = templateSquares({ shape: 'cone', lengthFt: 15 }, { x: 5, y: 5 }, { x: 6, y: 5 }, BOUNDS);
    expect(sq).not.toContainEqual({ x: 5, y: 5 });
    expect(sq).toContainEqual({ x: 6, y: 5 }); // tip
    expect(sq).toContainEqual({ x: 8, y: 5 }); // centre line, far edge
    expect(sq).toContainEqual({ x: 8, y: 6 }); // flares out with distance
    expect(sq).not.toContainEqual({ x: 6, y: 7 }); // tip stays narrow
    expect(sq).not.toContainEqual({ x: 4, y: 5 }); // never behind the origin
  });

  test('a 30-ft line aimed east is one square wide and six long', () => {
    const sq = templateSquares(
      { shape: 'line', lengthFt: 30, widthFt: 5 },
      { x: 5, y: 5 },
      { x: 6, y: 5 },
      BOUNDS,
    );
    expect(sq).toEqual([
      { x: 6, y: 5 },
      { x: 7, y: 5 },
      { x: 8, y: 5 },
      { x: 9, y: 5 },
      { x: 10, y: 5 },
      { x: 11, y: 5 },
    ]);
  });
});

describe('reachable / pathTo', () => {
  test('a 30-ft move on open ground reaches every square within 6', () => {
    const r = reachable({ x: 10, y: 7 }, 30, moveOpts());
    expect(r.get('16,7')?.costFt).toBe(30);
    expect(r.has('17,7')).toBe(false);
    expect(r.get('13,10')?.costFt).toBe(15); // diagonal, 3 squares
    expect(r.has('10,7')).toBe(false); // the start square is not itself a destination
  });

  test('difficult terrain doubles the cost of entering a square', () => {
    const difficult = (c: Coord) => c.x === 12 || c.x === 13; // full columns — unavoidable heading east
    const r = reachable(
      { x: 10, y: 7 },
      30,
      moveOpts({ costAt: (c) => (difficult(c) ? 10 : 5) }),
    );
    // 10->11 (5) ->12 (10) ->13 (10) = 25; one more open square = 30
    expect(r.get('14,7')?.costFt).toBe(30);
    expect(r.has('15,7')).toBe(false);
  });

  test('an occupied square can be crossed by allies but not ended on', () => {
    const ally = new Set(['13,7']);
    const r = reachable(
      { x: 10, y: 7 },
      30,
      moveOpts({ blockStop: (c) => ally.has(ckey(c)) }),
    );
    expect(r.has('13,7')).toBe(false); // cannot stop on the ally
    expect(r.has('16,7')).toBe(true); // but the path through it still works
  });

  test('pathTo routes around a wall', () => {
    const wall = new Set(['12,6', '12,7', '12,8']);
    const path = pathTo(
      { x: 10, y: 7 },
      { x: 14, y: 7 },
      moveOpts({ passable: (c) => !wall.has(ckey(c)) }),
    );
    expect(path).not.toBeNull();
    expect(path!.every((c) => !wall.has(ckey(c)))).toBe(true);
    expect(path![0]).toEqual({ x: 10, y: 7 });
    expect(path![path!.length - 1]).toEqual({ x: 14, y: 7 });
  });

  test('pathTo returns null when the destination is walled off', () => {
    const wall = new Set(['0,6', '1,6', '2,6', '0,8', '1,8', '2,8', '3,6', '3,7', '3,8']);
    const path = pathTo(
      { x: 10, y: 7 },
      { x: 1, y: 7 },
      { ...moveOpts({ passable: (c) => !wall.has(ckey(c)) }), bounds: { width: 4, height: 14 } },
    );
    expect(path).toBeNull();
  });

  test('stepToward clips to the movement budget and stops adjacent to an occupied target', () => {
    const enemy = { x: 18, y: 7 };
    const { path, end } = stepToward(
      { x: 10, y: 7 },
      enemy,
      30,
      moveOpts({ blockStop: (c) => c.x === enemy.x && c.y === enemy.y }),
    );
    expect(path[0]).toEqual({ x: 10, y: 7 });
    expect(chebyshev({ x: 10, y: 7 }, end)).toBe(6); // 30 ft consumed
    expect(adjacent(end, enemy)).toBe(false); // still closing
  });
});

describe('flanking', () => {
  test('allies on directly opposite sides flank', () => {
    const target = { x: 5, y: 5 };
    expect(flanking(target, { x: 4, y: 5 }, { x: 6, y: 5 })).toBe(true); // W / E
    expect(flanking(target, { x: 4, y: 4 }, { x: 6, y: 6 })).toBe(true); // NW / SE diagonal
  });

  test('adjacent but not opposite is not a flank', () => {
    const target = { x: 5, y: 5 };
    expect(flanking(target, { x: 4, y: 5 }, { x: 5, y: 6 })).toBe(false); // W / S
    expect(flanking(target, { x: 4, y: 5 }, { x: 4, y: 4 })).toBe(false); // both on the west side
  });

  test('a non-adjacent attacker or ally cannot flank', () => {
    const target = { x: 5, y: 5 };
    expect(flanking(target, { x: 3, y: 5 }, { x: 7, y: 5 })).toBe(false);
  });
});
