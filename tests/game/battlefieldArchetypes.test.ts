import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import { srdFsFetch } from '../helpers/srdFsFetch';
import { __setSrdFetch } from '../../src/data/srdSource';
import { __setMonsterFetch, loadStatBlock, type SrdStatBlock } from '../../src/data/monsterSource';
import { Monster } from '../../src/game/combat/Monster';
import {
  actFromPartyLevel,
  deriveFeatures,
  ARCHETYPES,
} from '../../src/game/combat/battlefieldArchetypes';
import { makeBattlefield } from '../../src/game/combat/battlefield';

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
