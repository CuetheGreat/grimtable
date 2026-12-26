import { describe, expect, test } from 'vitest';
import {
  HUNTER,
  buildDark,
  darkRefusal,
  darkView,
  foreseen,
  halfDark,
  owesRoll,
  plan,
  quietWay,
  tryDark,
  wayTo,
  type DarkAct,
  type DarkHall,
} from '../../src/game/rooms/darkHall';
import { spikePct, type BoardHero } from '../../src/game/rooms/pressureFloor';
import { TUNING } from '../../src/game/config/tuning';
import { die } from '../helpers/d20';
import { Seed } from '../../src/game/rng/seed';

const HEROES = ['Bram', 'Wren', 'Piety', 'Sable'];
const W = TUNING.PUZZLE.DARK.WIDTH;
const noRoll = () => {
  throw new Error('rolled for something free');
};
/** Open floor, with the thing in the middle and the door in the top right corner. */
const hall = (over: Partial<DarkHall> = {}): DarkHall => ({
  pillars: [],
  door: 8,
  barred: true,
  hunter: { square: 31, den: 31, heard: null, dazed: 0 },
  stones: 2,
  pace: { Bram: 2, Wren: 2, Piety: 2, Sable: 3 },
  at: { Bram: 0, Wren: 9, Piety: 18, Sable: 27 },
  danger: 0,
  open: false,
  ...over,
});
const seen = (h: DarkHall) =>
  darkView(
    h,
    HEROES.map((name) => ({ name, square: h.at[name] }) as BoardHero<DarkAct>),
  );

describe('Hall of Darkness', () => {
  test('it is always in the way, and can always be fooled without a roll', () => {
    for (let k = 0; k < 15; k++) {
      const act = ((k % 3) + 1) as 1 | 2 | 3;
      const h = buildDark(`d${k}`, act, HEROES, ['Sable']);
      expect(h.pillars).toHaveLength(TUNING.PUZZLE.DARK.PILLARS[act]);
      expect(h.pillars).not.toContain(h.hunter.square);
      expect(h.pace).toEqual({ Bram: 2, Wren: 2, Piety: 2, Sable: 3 });
      expect(quietWay(h, 27, 0)).toBe(false);
      expect(quietWay(h, 27, h.stones)).toBe(true);
      expect(halfDark(h)).toBe(false);
    }
  });

  test('creeping clear of it is free, and darksight goes further', () => {
    const h = hall();
    expect(darkRefusal(h, 'Bram', 'creep', 3, HEROES)).toMatch(/too far/);
    expect(tryDark(h, 'Bram', 'creep', 2, noRoll).path).toEqual([0, 1, 2]);
    expect(darkRefusal(h, 'Wren', 'creep', 2, HEROES)).toMatch(/standing there/);
    expect(darkRefusal(h, 'Sable', 'creep', 21, HEROES)).toBeNull();
  });

  test('coming beside it takes a roll; failing hurts and brings it on', () => {
    const h = hall({ at: { Bram: 20, Wren: 9, Piety: 18, Sable: 27 } });
    const e = tryDark(h, 'Bram', 'creep', 22, die(4));
    expect(e.hurtPct).toBe(spikePct(0));
    expect(h.at.Bram).toBe(22); // they get there all the same
    expect(h.danger).toBe(1);
    expect(owesRoll(h, [22, 23])).toBe(true); // and it is still on them
    const lucky = hall({ at: { Bram: 20, Wren: 9, Piety: 18, Sable: 27 } });
    expect(tryDark(lucky, 'Bram', 'creep', 22, die(20)).hurtPct).toBe(0);
    tryDark(lucky, 'Wren', 'creep', 10, noRoll);
    expect(lucky.hunter).toMatchObject({ square: 31, dazed: 0 });
    expect(tryDark(hall(), 'Bram', 'dash', 4, die(1)).roll!.success).toBe(false);
  });

  test('a stone draws it off, and it is slow to come home', () => {
    const h = hall({ at: { Bram: 0, Wren: 9, Piety: 18, Sable: 45 } });
    const e = tryDark(h, 'Sable', 'throw', 47, die(15));
    expect(e.others).toEqual([{ id: HUNTER, path: [31, 39, 47] }]);
    expect(h).toMatchObject({ stones: 1, hunter: { square: 47, heard: null } });
    tryDark(h, 'Bram', 'creep', 1, noRoll);
    expect(h.hunter.square).not.toBe(31); // one step a turn
    tryDark(h, 'Bram', 'creep', 2, noRoll);
    expect(h.hunter.square).toBe(31);
    tryDark(h, 'Sable', 'throw', 46, die(20));
    expect(h.stones).toBe(1);
    tryDark(h, 'Sable', 'throw', 48, die(3)); // at their own feet
    expect(h.last!.hurtPct).toBe(0);
    expect(Math.abs((h.hunter.square % W) - (45 % W))).toBeLessThan(3);
    expect(darkRefusal(h, 'Sable', 'throw', 46, HEROES)).toMatch(/no stones/);
  });

  test('it never stands on anybody, and the way round it is taken when there is one', () => {
    const h = hall({ at: { Bram: 0, Wren: 9, Piety: 18, Sable: 32 }, danger: 0 });
    h.hunter.heard = 32;
    tryDark(h, 'Bram', 'creep', 1, noRoll);
    expect(h.hunter.square).not.toBe(32);
    const g = { pillars: [], hunter: { square: 22, den: 22, heard: null, dazed: 0 } };
    expect(owesRoll(g, wayTo(g, 2, 6, 4)!)).toBe(false);
  });

  test('the door is no use until the chain is pulled, and that brings it running', () => {
    const h = hall({ at: { Bram: 7, Wren: 9, Piety: 18, Sable: 29 } });
    expect(tryDark(h, 'Bram', 'creep', 8, noRoll).crossed).toBe(false);
    h.hunter.square = 53;
    const e = tryDark(h, 'Sable', 'creep', 31, noRoll);
    expect(h.barred).toBe(false);
    expect(e.others![0].path).toHaveLength(1 + TUNING.PUZZLE.DARK.HUNT);
    h.at.Bram = 7;
    expect(tryDark(h, 'Bram', 'creep', 8, noRoll).crossed).toBe(true);
  });

  test('the door ends it, and what the player is shown is what happens', () => {
    const h = hall({ at: { Bram: 6, Wren: 9, Piety: 18, Sable: 27 }, barred: false });
    expect(halfDark(h)).toBe(true);
    const v = seen(h);
    expect(plan(v, v.heroes[0], 8, 'creep')).toMatchObject({ roll: false });
    const ghost = foreseen(v, v.heroes[1], 12, 'throw');
    const e = tryDark(h, 'Wren', 'throw', 12, die(15));
    expect(e.others![0].path).toEqual(ghost);
    expect(tryDark(h, 'Bram', 'creep', 8, die(15)).crossed).toBe(true);
    expect(h.open).toBe(true);
    expect(Object.values(h.at).every((i) => i % W === W - 1)).toBe(true);
  });

  test('it can never bar the way for good: a dash goes right past it', () => {
    // The only gap in a wall, and the thing is in it.
    const pillars = [4, 13, 22, 40, 49];
    const h = hall({ pillars, at: { Bram: 29, Wren: 9, Piety: 18, Sable: 27 }, stones: 0 });
    expect(darkRefusal(h, 'Bram', 'creep', 32, HEROES)).toBeTruthy();
    expect(darkRefusal(h, 'Bram', 'dash', 32, HEROES)).toBeNull();
    expect(tryDark(h, 'Bram', 'dash', 32, die(15)).path).toHaveLength(4);
    // And even with it at home, the chain can be snatched.
    const g = hall({ stones: 0, at: { Bram: 0, Wren: 9, Piety: 18, Sable: 29 } });
    tryDark(g, 'Sable', 'dash', 31, die(15));
    expect(g.barred).toBe(false);
    expect(g.hunter.square).not.toBe(31);
  });

  test('refuses what is not there', () => {
    const h = hall({ pillars: [1] });
    expect(darkRefusal(h, 'Bram', 'creep', 1, HEROES)).toBeTruthy();
    expect(darkRefusal(h, 'Bram', 'creep', 999, HEROES)).toBeTruthy();
    expect(darkRefusal(h, 'Bram', 'creep', 31, HEROES)).toBeTruthy();
    expect(darkRefusal(h, 'Nobody', 'throw', 10, HEROES)).toBeTruthy();
  });

  /** Always the square nearest the door. The wary one keeps clear of the thing and throws stones
   * behind it when it is in the way; the reckless one just goes. */
  const play = (seed: string, act: 1 | 2 | 3, wary: boolean) => {
    const h = buildDark(seed, act, HEROES, ['Sable']);
    const dice = new Seed(`${seed}:dice`);
    const rand = () => dice.nextFloat();
    let hurt = 0;
    for (let n = 0; n < 60 && !h.open; n++) {
      const v = seen(h);
      const me = v.heroes[1];
      // Walking distance to the chain, and then the door, round the pillars alone.
      const far = new Map([[h.barred ? h.hunter.den : h.door, 0]]);
      for (const [i, d] of far)
        for (let j = 0; j < W * v.height; j++)
          if (
            !far.has(j) &&
            !h.pillars.includes(j) &&
            Math.abs((i % W) - (j % W)) <= 1 &&
            Math.abs(Math.floor(i / W) - Math.floor(j / W)) <= 1
          )
            far.set(j, d + 1);
      const to = [...far.keys()].sort((a, b) => far.get(a)! - far.get(b)!);
      const nearer = to.filter((i) => far.get(i)! < far.get(me.square)!);
      const free = wary ? nearer.find((i) => plan(v, me, i, 'creep')?.roll === false) : undefined;
      const lure =
        wary && free == null && h.stones
          ? [...to].reverse().find((i) => plan(v, me, i, 'throw'))
          : undefined;
      const go = (a: DarkAct) => [a, nearer.find((i) => plan(v, me, i, a))] as const;
      const [a, i] =
        free != null
          ? (['creep', free] as const)
          : lure != null
            ? (['throw', lure] as const)
            : go('creep')[1] != null
              ? go('creep')
              : go('dash')[1] != null
                ? go('dash')
                : (['dash', to.find((j) => plan(v, me, j, 'dash'))] as const);
      hurt += tryDark(h, 'Wren', a, i!, () => die(1 + Math.floor(rand() * 20), 5, 15)()).hurtPct;
    }
    return { hurt, open: h.open ? 1 : 0 };
  };

  test.each([1, 2, 3] as const)('going round costs less than going through, act %i', (act) => {
    const N = 20;
    const mean = (wary: boolean) => {
      const runs = Array.from({ length: N }, (_, k) => play(`p${act}-${k}`, act, wary));
      const avg = (k: 'hurt' | 'open') => runs.reduce((a, r) => a + r[k], 0) / N;
      return { hurt: avg('hurt'), open: avg('open') };
    };
    const [wary, reckless] = [mean(true), mean(false)];
    if (process.env.PUZZLE_REPORT) console.log('dark', act, JSON.stringify({ wary, reckless }));
    expect(wary.open).toBe(1);
    expect(wary.hurt).toBeLessThan(reckless.hurt);
  });
});
