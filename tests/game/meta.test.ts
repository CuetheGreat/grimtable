import { describe, test, expect, beforeEach, afterAll } from 'vitest';
import {
  __setMetaStore,
  loadMeta,
  saveMeta,
  buyBoon,
  awardRunRewards,
  boonRank,
  BOONS,
} from '../../src/game/meta/metaStore';
import { applyBoons } from '../../src/game/meta/applyBoons';
import { Party } from '../../src/game/party/Party';
import type { CharacterOptions } from '../../src/engine/character';

function memStore() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}
beforeEach(() => __setMetaStore(memStore()));
afterAll(() => __setMetaStore(null));

function pc(name: string, overrides: Partial<CharacterOptions> = {}): CharacterOptions {
  return {
    name,
    abilityScores: { str: 16, dex: 12, con: 14, int: 10, wis: 12, cha: 10 },
    maxHP: 30,
    ac: 14,
    level: 3,
    characterClass: 'Fighter',
    ...overrides,
  };
}

describe('metaStore', () => {
  test('defaults, save, and reload', () => {
    const s = loadMeta();
    expect(s.currency).toBe(0);
    saveMeta({ ...s, currency: 500 });
    expect(loadMeta().currency).toBe(500);
  });

  test('awardRunRewards scales with floors, a win, and level', () => {
    const base = loadMeta();
    const loss = awardRunRewards(base, { floorsCleared: 6, won: false, level: 8 });
    const win = awardRunRewards(base, { floorsCleared: 6, won: true, level: 8 });
    expect(win.earned).toBeGreaterThan(loss.earned);
    expect(win.state.runsWon).toBe(1);
    expect(win.state.bestFloor).toBe(7);
  });

  test('buyBoon respects cost and max', () => {
    let s = { ...loadMeta(), currency: 1000 };
    const veteran = BOONS.find((b) => b.id === 'veteran')!;
    for (let i = 0; i < veteran.max; i++) {
      const r = buyBoon(s, 'veteran');
      expect(r.ok).toBe(true);
      s = r.state;
    }
    // At max now.
    expect(boonRank(s, 'veteran')).toBe(veteran.max);
    expect(buyBoon(s, 'veteran').ok).toBe(false);

    // Broke.
    const poor = { ...loadMeta(), currency: 10 };
    expect(buyBoon(poor, 'hardy').ok).toBe(false);
  });

  test('the Auspicious Start reroll boon is in the catalogue and rank-readable', () => {
    const boon = BOONS.find((b) => b.id === 'lucky-start');
    expect(boon).toBeDefined();
    expect(boonRank(loadMeta(), 'lucky-start')).toBe(0);
    const bought = buyBoon({ ...loadMeta(), currency: 1000 }, 'lucky-start');
    expect(bought.ok).toBe(true);
    expect(boonRank(bought.state, 'lucky-start')).toBe(1);
  });
});

describe('applyBoons', () => {
  test('Veteran adds gold; Field Kit adds potions; Hardy bumps HP; Quartermaster equips', () => {
    const party = new Party({ members: [pc('Bram'), pc('Wren', { characterClass: 'Wizard', ac: 11 })], gold: 0 });
    const meta = {
      version: 1 as const,
      currency: 0,
      boons: { veteran: 2, 'field-kit': 1, hardy: 1, armored: 1, 'second-breath': 2 },
      runsCompleted: 0,
      runsWon: 0,
      bestFloor: 0,
    };
    const hpBefore = party.members[0].maxHP;
    const eff = applyBoons(party, meta);

    expect(party.gold).toBe(300); // 150 * 2
    expect(party.members.every((m) => m.inventory.some((i) => i.name === 'Potion of Healing'))).toBe(true);
    expect(party.members[0].maxHP).toBe(hpBefore + 2 * 1 * 3); // +2/level/rank at level 3
    // Quartermaster: +1 weapon on the martial, +1 shield on the lowest-AC member.
    expect(party.member('Bram')!.inventory.some((i) => i.name === '+1 Weapon' && i.equipped)).toBe(true);
    expect(party.member('Wren')!.inventory.some((i) => i.name === '+1 Shield' && i.equipped)).toBe(true);
    expect(eff.extraShortRests).toBe(2);
  });

  test('no boons -> no changes', () => {
    const party = new Party({ members: [pc('Solo')], gold: 5 });
    const eff = applyBoons(party, loadMeta());
    expect(party.gold).toBe(5);
    expect(party.members[0].inventory).toHaveLength(0);
    expect(eff.extraShortRests).toBe(0);
  });
});
