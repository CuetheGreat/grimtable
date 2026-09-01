import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import { srdFsFetch } from '../helpers/srdFsFetch';
import {
  __setMonsterFetch,
  loadMonsterIndex,
  loadStatBlock,
  resolveSlug,
  entriesForCR,
} from '../../src/data/monsterSource';

beforeAll(() => __setMonsterFetch(srdFsFetch));
afterAll(() => __setMonsterFetch(null));

describe('bundled monster data', () => {
  test('the index has the full SRD roster', async () => {
    const index = await loadMonsterIndex();
    expect(index.length).toBeGreaterThan(300);
    expect(index.every((e) => e.slug && e.name && typeof e.cr === 'number')).toBe(true);
  });

  test('resolves names exactly and fuzzily', async () => {
    expect(await resolveSlug('Goblin')).toBe('goblin');
    expect(await resolveSlug('adult red dragon')).toBe('adult-red-dragon');
    expect(await resolveSlug('gobln')).toBe('goblin');
  });

  test('buckets by challenge rating', async () => {
    const cr025 = await entriesForCR(0.25);
    expect(cr025.length).toBeGreaterThan(5);
    expect(cr025.every((e) => e.cr === 0.25)).toBe(true);
  });

  test('loads a full stat block with attacks and keeps them unflattened', async () => {
    const goblin = await loadStatBlock('goblin');
    expect(goblin?.name).toBe('Goblin');
    expect(goblin?.hit_points).toBe(7);
    expect(Array.isArray(goblin?.actions)).toBe(true);
    expect(goblin?.actions?.some((a) => a.damage?.[0]?.damage_dice)).toBe(true);
  });
});
