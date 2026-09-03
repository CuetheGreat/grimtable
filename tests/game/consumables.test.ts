import { describe, test, expect, afterEach } from 'vitest';
import { Character, type AbilityScores } from '../../src/engine/character';
import { Party } from '../../src/game/party/Party';
import { consumeFromParty, applyConsumable } from '../../src/game/loot/consumables';
import { resetDiceRng } from '../../src/engine/dice';

afterEach(() => resetDiceRng());

const SCORES: AbilityScores = { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 };

function makeParty(): Party {
  const a = new Character({ name: 'A', abilityScores: { ...SCORES }, maxHP: 30, ac: 12 });
  const b = new Character({ name: 'B', abilityScores: { ...SCORES }, maxHP: 30, ac: 12 });
  return new Party({ members: [a.toJSON(), b.toJSON()] });
}

describe('consumeFromParty', () => {
  test('returns null and never throws when nobody holds the item', () => {
    const party = makeParty();
    expect(consumeFromParty(party, 'Torch')).toBeNull();
  });

  test('removes exactly one copy from the holder', () => {
    const party = makeParty();
    party.members[1].addItem({ name: 'Torch' });
    party.members[1].addItem({ name: 'Torch' });
    const who = consumeFromParty(party, 'Torch');
    expect(who?.name).toBe('B');
    expect(party.members[1].inventory.filter((i) => i.name === 'Torch')).toHaveLength(1);
  });
});

describe('applyConsumable', () => {
  test('heal rolls within the notation range and mends the neediest PC, then is consumed', () => {
    const party = makeParty();
    party.members[0].hp = 5; // A is neediest
    party.members[0].addItem({ name: 'Potion of Healing' }); // 2d4+2 → 4..10
    const before = party.members[0].hp;
    const r = applyConsumable(party, 'Potion of Healing');
    expect(r.ok).toBe(true);
    const gained = party.members[0].hp - before;
    expect(gained).toBeGreaterThanOrEqual(4);
    expect(gained).toBeLessThanOrEqual(10);
    expect(party.members.some((m) => m.inventory.some((i) => i.name === 'Potion of Healing'))).toBe(false);
  });

  test('antitoxin ends Poisoned and is consumed', () => {
    const party = makeParty();
    party.members[0].addCondition('Poisoned');
    party.members[0].addItem({ name: 'Antitoxin' });
    const r = applyConsumable(party, 'Antitoxin');
    expect(r.ok).toBe(true);
    expect(party.members[0].hasCondition('Poisoned')).toBe(false);
    expect(party.members[0].inventory.some((i) => i.name === 'Antitoxin')).toBe(false);
  });

  test('cure with nothing to cure is a no-op and keeps the item', () => {
    const party = makeParty();
    party.members[0].addItem({ name: 'Elixir of Health' });
    const r = applyConsumable(party, 'Elixir of Health', { pcName: 'A' });
    expect(r.ok).toBe(false);
    expect(party.members[0].inventory.some((i) => i.name === 'Elixir of Health')).toBe(true);
  });

  test('a bypass item is inert outside a puzzle', () => {
    const party = makeParty();
    party.members[0].addItem({ name: 'Torch' });
    const r = applyConsumable(party, 'Torch');
    expect(r.ok).toBe(false);
    expect(party.members[0].inventory.some((i) => i.name === 'Torch')).toBe(true);
  });
});
