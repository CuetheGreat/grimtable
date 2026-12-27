import { describe, expect, test } from 'vitest';
import {
  FLAWS,
  PLACES,
  buildForge,
  forgePlace,
  forgeRefusal,
  isDone,
  isMaster,
  layWork,
  passHeat,
  tryForge,
  type ForgeAct,
  type Work,
} from '../../src/game/rooms/forge';
import type { CheckResultView } from '../../src/game/rooms/skillCheck';

const HEROES = ['Bram', 'Sable', 'Orin', 'Wren'];
const WORK: Work = { op: 'temper', kind: 'weapon', label: 'Temper', gives: '', ember: 1, gold: 0 };
const lit = () => {
  const f = buildForge('forge', HEROES);
  layWork(f, WORK);
  return f;
};
type F = ReturnType<typeof lit>;
const go = (f: F, who: string, act: ForgeAct, success = true) =>
  tryForge(
    f,
    [],
    who,
    act,
    forgePlace(f, act),
    () => ({ dc: 12, success, roll: { chosen: 10, total: 10 } }) as unknown as CheckResultView,
  );
const no = (f: F, who: string, act: ForgeAct) =>
  forgeRefusal(f, [], who, act, forgePlace(f, act), HEROES);

describe("The Smith's Wager — rules", () => {
  test('red metal cannot be struck, yellow is worth one strike and white two', () => {
    const f = lit();
    expect(no(f, 'Bram', 'strike')).toMatch(/cold/);
    go(f, 'Sable', 'bellows', false);
    go(f, 'Bram', 'strike');
    expect([f.heat, f.shape]).toEqual([2, 1]);
    go(f, 'Orin', 'bellows');
    go(f, 'Wren', 'strike');
    expect([f.heat, f.shape, isDone(f), isMaster(f)]).toEqual([3, 3, true, false]);
  });

  test('a miss leaves the flaw that was shown, two at white heat, and one can be worked out', () => {
    const f = lit();
    const [first, second, third] = f.store;
    f.heat = 2;
    go(f, 'Bram', 'strike', false);
    expect(f.flaws).toEqual([first]);
    f.heat = 3;
    go(f, 'Sable', 'strike', false);
    expect(f.flaws).toEqual([first, second, third]);
    expect(f.shape).toBe(0);
    go(f, 'Orin', 'true', false);
    expect(f.flaws).toHaveLength(3);
    go(f, 'Wren', 'true');
    expect(f.flaws).toEqual([first, second]);
    expect(f.store).toEqual([third]);
  });

  test('whoever works one heat rests the next, and the metal cools', () => {
    const f = lit();
    go(f, 'Bram', 'bellows');
    expect(no(f, 'Bram', 'strike')).toMatch(/rest/);
    passHeat(f, 5);
    expect(f.heat).toBe(2);
    expect(no(f, 'Bram', 'strike')).toMatch(/rest/);
    expect(no(f, 'Sable', 'strike')).toBeNull();
    passHeat(f, 5);
    expect(no(f, 'Bram', 'bellows')).toBeNull();
  });

  test('a lone survivor can still finish the work', () => {
    const f = lit();
    go(f, 'Bram', 'bellows');
    expect(forgeRefusal(f, [], 'Bram', 'strike', PLACES.anvil, ['Bram'])).toMatch(/rest/);
    passHeat(f, 5);
    expect(forgeRefusal(f, [], 'Bram', 'strike', PLACES.anvil, ['Bram'])).toBeNull();
  });

  test('the imp steals a stone, or spoils the work when there is none, unless it is chased', () => {
    for (const [stones, chased] of [
      [5, false],
      [0, false],
      [5, true],
    ] as const) {
      const f = lit();
      passHeat(f, stones);
      passHeat(f, stones);
      if (chased) go(f, 'Bram', 'chase');
      expect(passHeat(f, stones).stolen).toBe(stones > 0 && !chased);
      expect(f.flaws).toHaveLength(stones ? 0 : 1);
    }
  });

  test('nobody stands on a thing, on somebody else or in the way of the imp', () => {
    const f = lit();
    f.imp = 1;
    f.flaws = [f.store[0]];
    for (const [k, act] of (['chase', 'bellows', 'strike', 'true'] as const).entries())
      go(f, HEROES[k], act);
    const taken = [...Object.values(f.at), PLACES.anvil, PLACES.bellows, PLACES.stones];
    expect(new Set(taken).size).toBe(7);
    expect(Object.values(f.at).every((i) => i >= 8 && i < 4 * 8)).toBe(true);
  });

  test('every flaw gives something and takes something', () => {
    for (const { bonus } of Object.values(FLAWS).flat()) {
      expect(Object.values(bonus).some((n) => n > 0)).toBe(true);
      expect(Object.values(bonus).some((n) => n < 0)).toBe(true);
    }
  });
});
