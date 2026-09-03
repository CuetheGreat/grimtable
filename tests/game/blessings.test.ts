import { describe, test, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { srdFsFetch } from '../helpers/srdFsFetch';
import { __setSrdFetch } from '../../src/data/srdSource';
import { __setMonsterFetch } from '../../src/data/monsterSource';
import { srdFinders } from '../../src/data/srdFinders';
import { resetRNG } from '../../src/game/rng/seed';
import { resetDiceRng } from '../../src/engine/dice';
import { rollAndAssignAbilityScores } from '../../src/game/progression/rollScores';
import { createParty, type PartyMemberChoice } from '../../src/game/progression/createParty';
import {
  BLESSINGS,
  blessingById,
  blessingsForGod,
  defaultRunModifiers,
  offerBlessings,
} from '../../src/game/rooms/blessings';

beforeAll(() => {
  __setSrdFetch(srdFsFetch);
  __setMonsterFetch(srdFsFetch);
});
afterAll(() => {
  __setSrdFetch(null);
  __setMonsterFetch(null);
});
beforeEach(() => {
  resetRNG();
  resetDiceRng();
});

const CHOICES: PartyMemberChoice[] = [
  { name: 'Bram', species: 'Dwarf', class: 'Fighter', background: 'Soldier', skillProficiencies: ['Athletics', 'Perception'], abilityScoreIncrease: { str: 2, con: 1 }, classEquipmentChoice: 'A', backgroundEquipmentChoice: 'A' },
  { name: 'Wren', species: 'Human', class: 'Wizard', background: 'Sage', skillProficiencies: ['Arcana', 'History'], abilityScoreIncrease: { int: 2, con: 1 }, classEquipmentChoice: 'A', backgroundEquipmentChoice: 'A' },
  { name: 'Piety', species: 'Halfling', class: 'Cleric', background: 'Acolyte', skillProficiencies: ['Insight', 'Religion'], abilityScoreIncrease: { wis: 2, cha: 1 }, armor: 'Scale Mail', shield: true, classEquipmentChoice: 'A', backgroundEquipmentChoice: 'A' },
  { name: 'Sable', species: 'Elf', class: 'Rogue', background: 'Criminal', skillProficiencies: ['Stealth', 'Acrobatics', 'Perception', 'Deception'], abilityScoreIncrease: { dex: 2, con: 1 }, classEquipmentChoice: 'A', backgroundEquipmentChoice: 'A' },
];

async function makeParty(seed = 'blessings') {
  const scores = CHOICES.map((c, i) =>
    rollAndAssignAbilityScores(seed, i, 0, { name: c.class, saving_throws: [] }).scores,
  );
  return createParty(CHOICES, scores, srdFinders);
}

describe('BLESSINGS catalogue', () => {
  test('every apply runs on a fresh party + default modifiers without throwing', async () => {
    for (const b of Object.values(BLESSINGS)) {
      const party = await makeParty();
      const mods = defaultRunModifiers();
      expect(() => b.apply({ party, mods })).not.toThrow();
    }
  });

  test('18 blessings, 1 greater + 2 lesser per god', () => {
    expect(Object.keys(BLESSINGS)).toHaveLength(18);
    const gods = new Set(Object.values(BLESSINGS).map((b) => b.god));
    for (const g of gods) {
      const pool = blessingsForGod(g);
      expect(pool.filter((b) => b.rarity === 'greater')).toHaveLength(1);
      expect(pool.filter((b) => b.rarity === 'lesser')).toHaveLength(2);
    }
  });
});

describe('trait blessings are idempotent', () => {
  test("Warlord's Edge raises the attack bonus by exactly 1 no matter how many times applied", async () => {
    const party = await makeParty();
    const mods = defaultRunModifiers();
    const bram = party.member('Bram')!;
    const before = bram.equipmentAttackBonus();
    const edge = blessingById('warlord-edge')!;
    edge.apply({ party, mods });
    edge.apply({ party, mods });
    edge.apply({ party, mods });
    expect(bram.equipmentAttackBonus()).toBe(before + 1);
    expect(bram.traits.filter((t) => t.name.startsWith('Blessing:') && t.attackBonus === 1)).toHaveLength(1);
  });

  test('Unbowed Resolve grants advantage on WIS saves', async () => {
    const party = await makeParty();
    const mods = defaultRunModifiers();
    blessingById('dawn-resolve')!.apply({ party, mods });
    const piety = party.member('Piety')!;
    expect(piety.traits.some((t) => (t.saveAdvantageAbilities ?? []).includes('wis'))).toBe(true);
  });
});

describe('mod blessings set the right field', () => {
  test('each mod blessing writes its absolute value', async () => {
    const cases: Array<[string, keyof ReturnType<typeof defaultRunModifiers>, unknown]> = [
      ['veiled-purse', 'goldMult', 1.25],
      ['veiled-hoard', 'treasureRarityStep', 1],
      ['veiled-fortune', 'freeRerollPerCombat', 1],
      ['dawn-succor', 'startOfCombatTempHpPerLevel', 1],
      ['deep-vigor', 'bonusMaxHpPerLevel', 3],
      ['deep-rest', 'shortRestClearsExhaustion', true],
      ['storm-haste', 'partyInitiativeBonus', 4],
      ['keeper-threshold', 'checkDcDelta', -2],
    ];
    for (const [id, field, value] of cases) {
      const party = await makeParty();
      const mods = defaultRunModifiers();
      blessingById(id)!.apply({ party, mods });
      expect(mods[field]).toBe(value);
    }
  });

  test("keeper-threshold also opens locked doors, idempotently", async () => {
    const party = await makeParty();
    const mods = defaultRunModifiers();
    expect(mods.freeLockOpen).toBe(false);
    const b = blessingById('keeper-threshold')!;
    b.apply({ party, mods });
    b.apply({ party, mods });
    expect(mods.freeLockOpen).toBe(true);
    expect(mods.checkDcDelta).toBe(-2);
  });
});

describe('deep-vigor', () => {
  test('onGrant bumps maxHP + hp by 3 * level; apply alone never changes HP', async () => {
    const party = await makeParty();
    const mods = defaultRunModifiers();
    const b = blessingById('deep-vigor')!;
    const before = party.members.map((m) => ({ max: m.maxHP, hp: m.hp }));
    b.apply({ party, mods });
    expect(party.members.map((m) => ({ max: m.maxHP, hp: m.hp }))).toEqual(before);
    b.onGrant!({ party, mods });
    party.members.forEach((m, i) => {
      const bump = 3 * (m.level ?? 1);
      expect(m.maxHP).toBe(before[i].max + bump);
      expect(m.hp).toBe(before[i].hp + bump);
    });
  });
});

describe('offerBlessings', () => {
  test('returns 3 / 2 / 1 by outcome, deterministic, never an owned id', () => {
    const full = offerBlessings('warlord', 'full', [], 'seed');
    const partial = offerBlessings('warlord', 'partial', [], 'seed');
    const zero = offerBlessings('warlord', 'zero', [], 'seed');
    expect(full).toHaveLength(3);
    expect(partial).toHaveLength(2);
    expect(zero).toHaveLength(1);
    expect(partial.every((b) => b.rarity === 'lesser')).toBe(true);
    expect(zero.every((b) => b.rarity === 'lesser')).toBe(true);
    expect(offerBlessings('warlord', 'full', [], 'seed').map((b) => b.id)).toEqual(
      full.map((b) => b.id),
    );
  });

  test('excludes owned ids and shrinks when the pool is exhausted', () => {
    const owned = ['warlord-edge', 'warlord-guard'];
    const offered = offerBlessings('warlord', 'full', owned, 'seed');
    expect(offered.map((b) => b.id)).toEqual(['warlord-onslaught']);
  });
});
