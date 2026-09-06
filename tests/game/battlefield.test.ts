/**
 * `makeBattlefield` — the procedural combat board: deterministic in seed, a light scatter of low
 * cover and difficult terrain in the mid-field, nothing in the deployment columns, and never a
 * full-width difficult band that would wall the board off.
 */
import { describe, test, expect } from 'vitest';
import { makeBattlefield, terrainAt, isWallAt } from '../../src/game/combat/battlefield';

const cells = (bf: ReturnType<typeof makeBattlefield>) =>
  Array.from({ length: bf.width * bf.height }, (_, i) => ({ x: i % bf.width, y: Math.floor(i / bf.width) }));

describe('makeBattlefield', () => {
  test('is deterministic in the seed', () => {
    const a = makeBattlefield('combat', 'seed-x');
    const b = makeBattlefield('combat', 'seed-x');
    expect(a.terrain).toEqual(b.terrain);
    expect(a.halfCover).toEqual(b.halfCover);
    expect(a.wall).toEqual(b.wall);
  });

  test('different seeds give different boards', () => {
    const a = makeBattlefield('combat', 'seed-a');
    const b = makeBattlefield('combat', 'seed-b');
    expect(a.terrain).not.toEqual(b.terrain);
  });

  test('scatters both low cover and difficult terrain, none in the deployment columns', () => {
    // Sample a spread of seeds so the RNG-light scatter is exercised.
    let sawCover = 0;
    let sawDifficult = 0;
    for (let s = 0; s < 20; s++) {
      const bf = makeBattlefield('combat', `bf-${s}`);
      const cover = cells(bf).filter((c) => bf.halfCover[c.y * bf.width + c.x]);
      const diff = cells(bf).filter((c) => terrainAt(bf, c) === 'difficult');
      if (cover.length) sawCover++;
      if (diff.length) sawDifficult++;
      // Nothing lands on the party's (x 1–3) or the near monster columns — keep x >= 5.
      for (const c of [...cover, ...diff]) expect(c.x).toBeGreaterThanOrEqual(5);
    }
    expect(sawCover).toBeGreaterThan(15);
    expect(sawDifficult).toBeGreaterThan(10);
  });

  test('never a full-column difficult band (every row must have an open, wall-free lane)', () => {
    for (let s = 0; s < 20; s++) {
      const bf = makeBattlefield('combat', `lane-${s}`);
      for (let y = 0; y < bf.height; y++) {
        const open = cells(bf).some(
          (c) => c.y === y && terrainAt(bf, c) === 'open' && !isWallAt(bf, c),
        );
        expect(open, `row ${y} of lane-${s} is fully blocked`).toBe(true);
      }
    }
  });
});
