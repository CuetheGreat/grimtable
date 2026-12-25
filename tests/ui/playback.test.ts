import { describe, expect, test } from 'vitest';
import type { CombatEvent } from '../../src/game/combat/events';
import { asShown, hpLoss } from '../../src/ui/board3d/playback';

const attack = (target: string, damage: number, outcome: 'hit' | 'miss' = 'hit'): CombatEvent => ({
  kind: 'attack',
  attacker: 'Bram',
  target,
  weapon: 'Maul',
  natural: 10,
  total: 15,
  targetAC: 12,
  outcome,
  damage,
  damageType: 'bludgeoning',
  mode: 'normal',
});
const save = (who: string, ability: string, total: number, effect: string): CombatEvent => ({
  kind: 'save',
  who,
  ability,
  dc: 12,
  natural: 5,
  total,
  success: false,
  effect,
});
const move = (actor: string, from: [number, number], to: [number, number]): CombatEvent => ({
  kind: 'move',
  actor,
  from: { x: from[0], y: from[1] },
  to: { x: to[0], y: to[1] },
});
// How things ended: the orc walked twice and died, Bram was healed.
const orc = { id: 'Orc', x: 5, y: 5, hp: 0, maxHp: 15, down: true };
const bram = { id: 'Bram', x: 1, y: 1, hp: 20, maxHp: 30, down: false };
const events: CombatEvent[] = [
  move('Orc', [9, 5], [7, 5]),
  attack('Orc', 4),
  move('Orc', [7, 5], [5, 5]),
  save('Bram', 'heal', 6, 'Healing Word'),
  attack('Orc', 30),
  { kind: 'defeated', who: 'Orc', xp: 100 },
];
const before = new Map([
  ['Orc', 12],
  ['Bram', 14],
]);
const at = (seen: number) => asShown([orc, bram], events.slice(seen), before);

describe('asShown', () => {
  test('starts from where everyone was', () => {
    expect(at(0)[0]).toMatchObject({ x: 9, hp: 12, down: false });
    expect(at(0)[1]).toMatchObject({ x: 1, hp: 14 });
  });
  test('each event takes effect when it is seen', () => {
    expect(at(1)[0].x).toBe(7);
    expect(at(3)[0]).toMatchObject({ x: 5, down: false });
    expect(at(5)[0]).toMatchObject({ hp: 1, down: false });
    expect(at(4)[1].hp).toBe(20);
  });
  test('ends exactly on the real state', () => {
    expect(at(events.length)).toEqual([orc, bram]);
  });
  test('someone brought back stays down until it happens', () => {
    const up: CombatEvent = {
      kind: 'death-save',
      who: 'Bram',
      natural: 20,
      result: 'revive',
      successes: 0,
      failures: 0,
    };
    expect(asShown([{ ...bram, hp: 1 }], [up], new Map([['Bram', 0]]))[0]).toMatchObject({
      down: true,
    });
  });
});

test('hpLoss reads attacks, save damage and healing, and nothing else', () => {
  expect(hpLoss(attack('Orc', 7))).toEqual({ who: 'Orc', by: 7, type: 'bludgeoning' });
  expect(hpLoss(attack('Orc', 7, 'miss'))).toBeNull();
  expect(hpLoss(save('Orc', 'dex', 8, 'Fire Breath (24 fire)'))).toEqual({ who: 'Orc', by: 24, type: 'fire' });
  expect(hpLoss(save('Orc', 'wis', 8, 'frightened'))).toBeNull();
});
