import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import { srdFsFetch } from '../helpers/srdFsFetch';
import { __setSrdFetch } from '../../src/data/srdSource';
import { __setMonsterFetch, loadStatBlock, type SrdStatBlock } from '../../src/data/monsterSource';
import { Monster } from '../../src/game/combat/Monster';
import {
  actFromPartyLevel,
  deriveFeatures,
  ARCHETYPES,
  isConnected,
  stampConnected,
  type Archetype,
  type EncounterFeatures,
} from '../../src/game/combat/battlefieldArchetypes';
import { blankBattlefield, isWallAt, makeBattlefield } from '../../src/game/combat/battlefield';
import { Seed } from '../../src/game/rng/seed';

beforeAll(() => {
  __setSrdFetch(srdFsFetch);
  __setMonsterFetch(srdFsFetch);
});
afterAll(() => {
  __setSrdFetch(null);
  __setMonsterFetch(null);
});

async function mob(slug: string, n = 1): Promise<Monster[]> {
  const b = (await loadStatBlock(slug)) as SrdStatBlock;
  return Array.from({ length: n }, (_, i) => new Monster(b, { instanceLabel: `${b.name} ${i + 1}` }));
}

describe('actFromPartyLevel', () => {
  test('maps party level to the run act off the DIFFICULTY_RAMP bands (4 / 9)', () => {
    expect(actFromPartyLevel(4)).toBe(1);
    expect(actFromPartyLevel(5)).toBe(2);
    expect(actFromPartyLevel(9)).toBe(2);
    expect(actFromPartyLevel(10)).toBe(3);
    expect(actFromPartyLevel(20)).toBe(3);
  });
});

describe('deriveFeatures', () => {
  test('reports count, max footprint, and act from the monster set', async () => {
    const monsters = [...(await mob('goblin', 4)), ...(await mob('ogre', 1))];
    const f = deriveFeatures(monsters, 8, 'combat');
    expect(f.roomKind).toBe('combat');
    expect(f.monsterCount).toBe(5);
    expect(f.maxFootprint).toBe(2); // the ogre is Large
    expect(f.act).toBe(2); // party level 8 -> act 2
  });

  test('ranged fraction counts monsters with any ranged attack profile', async () => {
    // goblin -> Shortbow (ranged); wolf -> Bite only (melee).
    const mixed = [...(await mob('goblin', 2)), ...(await mob('wolf', 2))];
    expect(deriveFeatures(mixed, 5, 'combat').rangedFraction).toBeCloseTo(0.5);
    // ogre carries javelins, so a goblin + ogre pack is fully ranged-capable.
    const bothRanged = [...(await mob('goblin', 1)), ...(await mob('ogre', 1))];
    expect(deriveFeatures(bothRanged, 5, 'combat').rangedFraction).toBeCloseTo(1);
  });

  test('an empty monster set is well-defined', () => {
    const f = deriveFeatures([], 3, 'boss');
    expect(f.monsterCount).toBe(0);
    expect(f.maxFootprint).toBe(1);
    expect(f.rangedFraction).toBe(0);
    expect(f.act).toBe(1);
  });
});

const FEATURES: EncounterFeatures = {
  roomKind: 'combat',
  monsterCount: 4,
  maxFootprint: 1,
  rangedFraction: 0,
  act: 2,
};

const wallCells = (bf: ReturnType<typeof blankBattlefield>): { x: number; y: number }[] => {
  const out: { x: number; y: number }[] = [];
  for (let y = 0; y < bf.height; y++)
    for (let x = 0; x < bf.width; x++) if (bf.wall[y * bf.width + x]) out.push({ x, y });
  return out;
};

describe('structural archetypes', () => {
  test('registry holds the four v1 archetypes', () => {
    expect(Object.keys(ARCHETYPES).sort()).toEqual(
      ['chasmSplit', 'chokepointCorridor', 'openCavern', 'pillaredHall'].sort(),
    );
  });

  test('open cavern lays no walls and some cover', () => {
    const bf = blankBattlefield();
    ARCHETYPES.openCavern.stamp(bf, new Seed('oc'), FEATURES);
    expect(bf.wall.some(Boolean)).toBe(false);
    expect(bf.halfCover.some(Boolean)).toBe(true);
  });

  test('pillared hall lays wall pillars, all in the mid-field', () => {
    const bf = blankBattlefield();
    ARCHETYPES.pillaredHall.stamp(bf, new Seed('ph'), FEATURES);
    const walls = wallCells(bf);
    expect(walls.length).toBeGreaterThanOrEqual(3);
    // Nothing in the deployment columns.
    expect(walls.every((c) => c.x >= 5 && c.x <= bf.width - 6)).toBe(true);
  });

  test('chokepoint corridor is a vertical wall run with a >= 2-wide gap', () => {
    const bf = blankBattlefield();
    ARCHETYPES.chokepointCorridor.stamp(bf, new Seed('cc'), FEATURES);
    const walls = wallCells(bf);
    // Pick the column carrying the most wall — the corridor spine.
    const byCol = new Map<number, number>();
    for (const c of walls) byCol.set(c.x, (byCol.get(c.x) ?? 0) + 1);
    const spine = [...byCol.entries()].sort((a, b) => b[1] - a[1])[0][0];
    const openRows: number[] = [];
    for (let y = 0; y < bf.height; y++) if (!isWallAt(bf, { x: spine, y })) openRows.push(y);
    // At least two contiguous open rows on the spine.
    const contiguous = openRows.some((y) => openRows.includes(y + 1));
    expect(contiguous).toBe(true);
    // Deployment columns are wall-free.
    for (const x of [1, 2, 3, bf.width - 2, bf.width - 3, bf.width - 4])
      for (let y = 0; y < bf.height; y++) expect(isWallAt(bf, { x, y })).toBe(false);
  });

  test('chasm split is a full-height divide with 2-4 open crossing rows', () => {
    const bf = blankBattlefield();
    ARCHETYPES.chasmSplit.stamp(bf, new Seed('cs'), FEATURES);
    const wx = Math.floor(bf.width / 2);
    let openOnDivide = 0;
    for (let y = 0; y < bf.height; y++) if (!isWallAt(bf, { x: wx, y })) openOnDivide++;
    expect(openOnDivide).toBeGreaterThanOrEqual(2);
    expect(openOnDivide).toBeLessThanOrEqual(4);
    // The divide is the only walled column.
    expect(wallCells(bf).every((c) => c.x === wx)).toBe(true);
  });

  test('start bands are non-wall, in-bounds, and side-correct for chasm', () => {
    for (const id of Object.keys(ARCHETYPES)) {
      const bf = blankBattlefield();
      ARCHETYPES[id].stamp(bf, new Seed(`sb-${id}`), FEATURES);
      const bands = ARCHETYPES[id].startBands(bf);
      for (const side of [bands.party, bands.monsters]) {
        expect(side.length).toBeGreaterThan(0);
        for (const c of side) {
          expect(c.x >= 0 && c.x < bf.width && c.y >= 0 && c.y < bf.height).toBe(true);
          expect(isWallAt(bf, c)).toBe(false);
        }
      }
    }
    const bf = blankBattlefield();
    ARCHETYPES.chasmSplit.stamp(bf, new Seed('cs-sides'), FEATURES);
    const wx = Math.floor(bf.width / 2);
    const bands = ARCHETYPES.chasmSplit.startBands(bf);
    expect(bands.party.every((c) => c.x < wx)).toBe(true);
    expect(bands.monsters.every((c) => c.x > wx)).toBe(true);
  });

  test('determinism: same seed + features -> identical board', () => {
    for (const id of Object.keys(ARCHETYPES)) {
      const a = blankBattlefield();
      const b = blankBattlefield();
      ARCHETYPES[id].stamp(a, new Seed(`det-${id}`), FEATURES);
      ARCHETYPES[id].stamp(b, new Seed(`det-${id}`), FEATURES);
      expect(a.wall).toEqual(b.wall);
      expect(a.terrain).toEqual(b.terrain);
      expect(a.halfCover).toEqual(b.halfCover);
    }
  });
});

describe('connectivity guarantee', () => {
  test('isConnected: a fully walled-off column is reported not connected', () => {
    const bf = blankBattlefield();
    for (let y = 0; y < bf.height; y++) bf.wall[y * bf.width + 10] = true;
    expect(isConnected(bf, { x: 1, y: 7 })).toBe(false);
  });

  test('isConnected: a chasm layout with crossings is connected', () => {
    const bf = blankBattlefield();
    ARCHETYPES.chasmSplit.stamp(bf, new Seed('conn-cs'), FEATURES);
    const anchor = ARCHETYPES.chasmSplit.startBands(bf).party[0];
    expect(isConnected(bf, anchor)).toBe(true);
  });

  test('Covers AE6. an isolating stamp falls back to open cavern after retries', () => {
    const isolator: Archetype = {
      id: 'isolator',
      stamp(bf) {
        for (let y = 0; y < bf.height; y++) bf.wall[y * bf.width + 10] = true; // no crossing
      },
      startBands: (bf) => ({
        party: [{ x: 1, y: Math.floor(bf.height / 2) }],
        monsters: [{ x: bf.width - 2, y: Math.floor(bf.height / 2) }],
      }),
    };
    const { bf, archetypeId } = stampConnected(isolator, 'iso-seed', FEATURES);
    expect(archetypeId).toBe('openCavern');
    expect(isConnected(bf, { x: 1, y: 7 })).toBe(true);
  });

  test('every archetype yields a connected board across a seed sweep', () => {
    for (const id of Object.keys(ARCHETYPES)) {
      for (let s = 0; s < 12; s++) {
        const { bf } = stampConnected(ARCHETYPES[id], `sweep-${id}-${s}`, FEATURES);
        const anchor = ARCHETYPES[id].startBands(bf).party[0];
        expect(isConnected(bf, anchor)).toBe(true);
      }
    }
  });

  test('stampConnected is deterministic for a fixed seed', () => {
    const a = stampConnected(ARCHETYPES.chokepointCorridor, 'det-conn', FEATURES);
    const b = stampConnected(ARCHETYPES.chokepointCorridor, 'det-conn', FEATURES);
    expect(a.archetypeId).toBe(b.archetypeId);
    expect(a.bf.wall).toEqual(b.bf.wall);
    expect(a.bf.terrain).toEqual(b.bf.terrain);
  });
});

describe('makeBattlefield opts (signature only at this stage)', () => {
  test('the archetype registry exists (filled in by later units)', () => {
    expect(typeof ARCHETYPES).toBe('object');
  });

  test('makeBattlefield with no opts is unchanged and deterministic for a seed', () => {
    const a = makeBattlefield('combat', 'archetypes-fixed');
    const b = makeBattlefield('combat', 'archetypes-fixed');
    expect(a.wall).toEqual(b.wall);
    expect(a.terrain).toEqual(b.terrain);
    expect(a.halfCover).toEqual(b.halfCover);
    // Still the light scatter: no walls on a non-boss board, some cover present.
    expect(a.wall.some(Boolean)).toBe(false);
    expect(a.halfCover.some(Boolean)).toBe(true);
  });
});
