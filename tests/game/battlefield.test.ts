/**
 * `makeBattlefield` — the procedural combat board: deterministic in seed, an archetype-driven
 * layout (open cavern / pillared hall / chokepoint / chasm) with cover and difficult terrain in
 * the mid-field, deployment bands kept clear of walls, and every row left with an open lane.
 */
import { describe, test, expect } from 'vitest';
import { terrainAt, isWallAt } from '../../src/game/combat/battlefield';
import { makeBattlefield } from '../../src/game/combat/battlefieldArchetypes';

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

  test('lays cover and difficult terrain in the mid-field, deployment bands kept wall-free', () => {
    let sawCover = 0;
    let sawDifficult = 0;
    for (let s = 0; s < 30; s++) {
      const bf = makeBattlefield('combat', `bf-${s}`);
      const cover = cells(bf).filter((c) => bf.halfCover[c.y * bf.width + c.x]);
      const diff = cells(bf).filter((c) => terrainAt(bf, c) === 'difficult');
      if (cover.length) sawCover++;
      if (diff.length) sawDifficult++;
      // Cover / difficult stay out of the near columns.
      for (const c of [...cover, ...diff]) expect(c.x).toBeGreaterThanOrEqual(5);
      // Deployment band squares are never walls.
      for (const c of [...(bf.startBands?.party ?? []), ...(bf.startBands?.monsters ?? [])])
        expect(isWallAt(bf, c)).toBe(false);
    }
    // Across a spread of archetypes, some boards carry cover and some carry difficult terrain.
    expect(sawCover).toBeGreaterThan(5);
    expect(sawDifficult).toBeGreaterThan(5);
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
