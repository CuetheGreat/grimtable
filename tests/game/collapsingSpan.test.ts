import { describe, expect, test } from 'vitest';
import {
  bestWay,
  buildSpan,
  isAcross,
  planCrossing,
  spanRefusal,
  trySpan,
  waysOf,
  type CollapsingSpan,
} from '../../src/game/rooms/collapsingSpan';
import { dartPct, spikePct } from '../../src/game/rooms/pressureFloor';
import { TUNING } from '../../src/game/config/tuning';
import { die } from '../helpers/d20';

const WEIGHT = { Bram: 2, Wren: 1, Piety: 1, Sable: 1 };
const HEROES = Object.keys(WEIGHT);
const { WIDTH: W, HEIGHT: H } = TUNING.PUZZLE.SPAN;
const noRoll = () => {
  throw new Error('rolled for a slab that holds');
};
const freeOf = (s: CollapsingSpan) => HEROES.filter((n) => !isAcross(s, n));

/** A bridge drawn by hand: digits are what a slab bears, `.` has fallen, `#` is bank. */
const drawn = (rows: string[]): CollapsingSpan => ({
  seed: 'drawn',
  bears: [...rows.join('')].map((c) => (c === '.' ? null : c === '#' ? 0 : Number(c))),
  at: Object.fromEntries(HEROES.map((n, k) => [n, k * W])),
  weight: WEIGHT,
  wedged: [],
});
const LANE = ['#3333333#', '#.......#', '#.......#', '#.......#'];

describe('Collapsing Span', () => {
  test('no bridge bears everyone, and every bridge can be crossed for the rolls it promises', () => {
    for (let k = 0; k < 60; k++) {
      const act = ((k % 3) + 1) as 1 | 2 | 3;
      const s = buildSpan(`s${k}`, act, WEIGHT);
      expect(planCrossing(s, HEROES).rolls).toBe(TUNING.PUZZLE.SPAN.ROLLS[act]);
    }
  });

  test('a walk over sound slabs is free and wears each by what the hero weighs', () => {
    const s = drawn(LANE);
    expect(trySpan(s, 'Bram', 'cross', 4, HEROES, noRoll).path).toEqual([0, 1, 2, 3, 4]);
    expect(s.bears.slice(1, 6)).toEqual([1, 1, 1, 1, 3]);
    // Bram is standing there: the others can pass, not stop.
    expect(spanRefusal(s, 'Wren', 'cross', 4, HEROES)).toBeTruthy();
    expect(waysOf(s, 'Wren', HEROES)[8].free).toBe(true);
    // Whoever is over keeps their place on the far bank.
    const t = drawn(['#9999999#', ...LANE.slice(1)]);
    trySpan(t, 'Bram', 'cross', 8, HEROES, noRoll);
    expect(spanRefusal(t, 'Wren', 'cross', 8, HEROES.slice(1))).toBeTruthy();
    expect(waysOf(t, 'Wren', HEROES.slice(1))[8 + W].free).toBe(true);
    // The lane behind will not take Bram again, so going back would be a roll.
    expect(waysOf(s, 'Bram', HEROES)[3].free).toBe(false);
  });

  test('a slab that will not hold you is a roll; failing hurts and shakes stone loose', () => {
    const rows = ['#0333333#', '#0333333#', '#.......#', '#.......#'];
    const made = drawn(rows);
    expect(trySpan(made, 'Bram', 'cross', 1, HEROES, die(15)).hurtPct).toBe(0);
    expect(made.at.Bram).toBe(1);

    const failed = drawn(rows);
    expect(trySpan(failed, 'Bram', 'cross', 1, HEROES, die(4)).hurtPct).toBe(spikePct(0));
    expect(failed.at.Bram).toBe(1); // hurt, but on the way
    // A 1 cracks everything around, and what was already cracked falls.
    const worst = drawn(rows);
    trySpan(worst, 'Bram', 'cross', 1, HEROES, die(1, 30, 5));
    expect([worst.bears[2], worst.bears[W + 1], worst.bears[W + 2]]).toEqual([2, null, 2]);
  });

  test('the last way over never falls', () => {
    const s = drawn(['#0000000#', ...LANE.slice(1)]);
    trySpan(s, 'Wren', 'cross', 1, HEROES, die(1, 30, 5));
    expect(s.bears[2]).toBe(0);
  });

  test('a leap clears a gap without wearing what is under it', () => {
    const s = drawn(['#.333333#', '#.......#', '#3333333#', '#.......#']);
    expect(spanRefusal(s, 'Bram', 'leap', 3, HEROES)).toBeTruthy(); // too far
    trySpan(s, 'Bram', 'leap', 2, HEROES, die(15));
    expect(s.at.Bram).toBe(2);
    expect(s.bears[2]).toBe(1);
  });

  test('a wedge makes a worn slab bear more, once', () => {
    const s = drawn(['#1333333#', ...LANE.slice(1)]);
    trySpan(s, 'Wren', 'wedge', 1, HEROES, die(15));
    expect(s.bears[1]).toBe(3);
    expect(s.at.Wren % W).toBe(0);
    expect(spanRefusal(s, 'Piety', 'wedge', 1, HEROES)).toBeTruthy();
    const slip = drawn(['#1333333#', ...LANE.slice(1)]);
    expect(trySpan(slip, 'Wren', 'wedge', 1, HEROES, die(4)).hurtPct).toBe(dartPct);
    expect(spanRefusal(slip, 'Piety', 'wedge', 1, HEROES)).toBeTruthy();
  });

  /* Two parties on the same bridges, at 55% for every roll. The careful one plans the order and
   * the way; the reckless one goes in marching order by the straightest line. */
  /** The first slab of the best way, wherever along the bank it starts. */
  const onto = (s: CollapsingSpan, who: string) =>
    bestWay(s, who).find((i) => i !== s.at[who] && i % W > 0)!;
  const play = (seed: string, act: 1 | 2 | 3, style: 'careful' | 'greedy' | 'reckless') => {
    const s = buildSpan(seed, act, WEIGHT);
    let x = [...seed].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 2147483647, 7);
    const d20 = () => ((x = (x * 48271) % 2147483647) % 20) + 1;
    let [hurt, rolls] = [0, 0];
    const straight = (who: string) => {
      const from = s.at[who];
      const next = [0, -W, W].map((d) => from + 1 + d);
      const ok = next.find((i) => i >= 0 && i < W * H && s.bears[i] != null);
      return ok ?? onto(s, who);
    };
    for (let n = 0; n < 200 && !s.last?.crossed; n++) {
      const free = freeOf(s);
      // Whoever is already on the bridge finishes first.
      const who =
        free.find((h) => s.at[h] % W > 0) ??
        (style === 'careful' ? planCrossing(s, free).first : free[0]);
      let square = style === 'reckless' ? straight(who) : onto(s, who);
      // Any place left on the far bank will do.
      if (square % W === W - 1)
        square = Number(Object.keys(waysOf(s, who, free)).find((i) => Number(i) % W === W - 1));
      const e = trySpan(s, who, 'cross', square, free, () => die(d20(), 2, 12)());
      hurt += e.hurtPct;
      if (e.roll) rolls++;
    }
    expect(s.last?.crossed).toBe(true);
    return { hurt, rolls };
  };

  test('both a careful and a reckless party get over, and thinking is much the cheaper way', () => {
    const N = process.env.SPAN_REPORT ? 40 : 15; // planning every order is slow, and the gap is wide
    for (const act of [1, 2, 3] as const) {
      const mean = (style: 'careful' | 'greedy' | 'reckless') => {
        const runs = Array.from({ length: N }, (_, k) => play(`p${act}-${k}`, act, style));
        const avg = (k: 'hurt' | 'rolls') => runs.reduce((a, r) => a + r[k], 0) / N;
        return { hurt: avg('hurt'), rolls: avg('rolls') };
      };
      const [careful, reckless] = [mean('careful'), mean('reckless')];
      if (process.env.SPAN_REPORT)
        console.log(act, JSON.stringify({ careful, greedy: mean('greedy'), reckless }));
      expect(careful.hurt).toBeLessThan(reckless.hurt * 0.65);
    }
  }, 20_000);
});
