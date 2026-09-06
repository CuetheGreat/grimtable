import { describe, test, expect } from 'vitest';
import { RELICS, relicById, offerRelics } from '../../src/game/rooms/relics';
import { defaultRunModifiers } from '../../src/game/rooms/blessings';

describe('RELICS', () => {
  test('every relic has a stable id, name, desc and a callable apply', () => {
    for (const [id, r] of Object.entries(RELICS)) {
      expect(r.id).toBe(id);
      expect(typeof r.name).toBe('string');
      expect(typeof r.desc).toBe('string');
      expect(typeof r.apply).toBe('function');
    }
    expect(Object.keys(RELICS).length).toBeGreaterThanOrEqual(6);
  });

  test('a mod relic moves the right RunModifiers field (applied once per rebuild)', () => {
    // GSM.rebuildRelics always runs after rebuildModifiers() has reset mods to default, so each
    // relic's additive apply lands exactly once per lifecycle.
    const mods = defaultRunModifiers();
    relicById('swift')!.apply({ party: { members: [] } as never, mods });
    expect(mods.partyInitiativeBonus).toBe(3);
    const mods2 = defaultRunModifiers();
    relicById('greedy')!.apply({ party: { members: [] } as never, mods: mods2 });
    expect(mods2.goldMult).toBeCloseTo(1.15);
  });

  test('offerRelics is deterministic and excludes owned ids', () => {
    const a = offerRelics('seed-1', []).map((r) => r.id);
    const b = offerRelics('seed-1', []).map((r) => r.id);
    expect(a).toEqual(b);
    expect(a).toHaveLength(3);

    const owned = a.slice(0, 2);
    const next = offerRelics('seed-1', owned).map((r) => r.id);
    expect(next.some((id) => owned.includes(id))).toBe(false);
  });
});
