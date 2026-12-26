import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { CombatChoice } from '../../src/game/combat/CombatSession';
import type { Character } from '../../src/engine/character';
import { chanceToHit } from '../../src/game/combat/resolveAttack';
import { advanceTo, installSrdShims, removeSrdShims, scenario } from '../helpers/combatScenario';
import type { Scenario } from '../helpers/combatScenario';

beforeAll(installSrdShims);
afterAll(removeSrdShims);

type Rolled = Extract<CombatChoice, { kind: 'attack' | 'cast' }>;

const setUp: Record<string, { who: string; gap: number; twist?: (s: Scenario) => void }> = {
  'a plain swing': { who: 'Bram', gap: 1 },
  'a swing at someone prone': {
    who: 'Bram',
    gap: 1,
    twist: (s) => s.monsters[0].addCondition('Prone'),
  },
  'a poisoned swing': {
    who: 'Bram',
    gap: 1,
    twist: (s) => s.party.members[0].addCondition('Poisoned'),
  },
  'a shot from a distance': { who: 'Sable', gap: 5 },
  'a shot with a foe in reach': { who: 'Sable', gap: 1 },
  'a shot past cover': {
    who: 'Sable',
    gap: 5,
    twist: (s) => (s.enc.battlefield.halfCover[4 * s.enc.battlefield.width + 5] = true),
  },
  'a spell attack': { who: 'Wren', gap: 4 },
};

describe('the chance shown is the chance rolled', () => {
  test.each(Object.entries(setUp))('%s', async (_, { who, gap, twist }) => {
    const party = ['Bram', 'Wren', 'Piety', 'Sable'].filter((n) => n !== who);
    const s = await scenario({
      monsters: [{ slug: 'goblin', label: 'Goblin 1', at: { x: 2 + gap, y: 4 } }],
      partyAt: Object.fromEntries([
        [who, { x: 2, y: 4 }],
        ...party.map((n, i) => [n, { x: 0, y: i }]),
      ]),
      spellbook: true,
    });
    const inside = s.session as unknown as { turn: Record<string, unknown> };
    advanceTo(s.session, who);
    s.enc.slot('Goblin 1')!.pos = { x: 2 + gap, y: 4 };
    s.enc.slot(who)!.pos = { x: 2, y: 4 };
    const goblin = s.monsters[0];
    const said = () =>
      s.session.choices().filter((c): c is Rolled => 'hitPct' in c && c.hitPct != null);
    const plain = said()[0].hitPct;
    if (twist) {
      twist(s);
      expect(said()[0].hitPct).not.toBe(plain);
    }
    Object.assign(goblin, { hp: 1e9, maxHp: 1e9 });
    const fresh = { ...inside.turn };

    const hero = s.enc.slot(who)!.ref as Character;
    const full = [...hero.spellSlots];
    for (const c of said()) {
      let hits = 0;
      const N = 4000;
      for (let i = 0; i < N; i++) {
        Object.assign(inside.turn, fresh);
        hero.spellSlots = [...full];
        const roll = s.session.act(c).find((e) => e.kind === 'attack');
        if (roll?.kind === 'attack' && /hit|crit$/.test(roll.outcome)) hits++;
      }
      expect(Math.abs((hits / N) * 100 - c.hitPct!), `${c.label} said ${c.hitPct}%`).toBeLessThan(
        3,
      );
    }
  });

  test('a 1 always misses, a 20 always hits, and a wide crit range counts', () => {
    expect(chanceToHit(30, 10)).toBe(95);
    expect(chanceToHit(0, 40)).toBe(5);
    expect(chanceToHit(0, 40, {}, 19)).toBe(10);
    expect(chanceToHit(5, 15)).toBe(55);
    expect(chanceToHit(5, 15, { advantage: true })).toBe(80);
    expect(chanceToHit(5, 15, { disadvantage: true })).toBe(30);
    expect(chanceToHit(5, 15, { advantage: true, disadvantage: true })).toBe(55);
  });
});
