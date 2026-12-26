import { describe, expect, test } from 'vitest';
import {
  ROLL,
  buildLock,
  isOpen,
  lockRefusal,
  lockView,
  ringAt,
  seemingTurn,
  solveLock,
  tryRing,
  wouldBurn,
  type RingAct,
  type SigilLock,
} from '../../src/game/rooms/sigilLock';
import { dartPct, spikePct } from '../../src/game/rooms/pressureFloor';
import { TUNING } from '../../src/game/config/tuning';
import { die } from '../helpers/d20';

const HEROES = ['Bram', 'Wren', 'Piety', 'Sable'];
type ActNo = 1 | 2 | 3;
const noRoll = () => {
  throw new Error('rolled though nothing burning moved');
};
const view = (l: SigilLock) => lockView(l, []);
const sq = (l: SigilLock, ring: number) => view(l).rings[ring].square;

/** Three rings: the inner drags the middle along, the middle drags the outer back. */
const lock = (rings: number[]): SigilLock => ({
  seed: 'x',
  rings,
  drags: [[[1, 1]], [[2, -1]], [[0, 1]]],
  known: [true, true, true],
  held: null,
  at: Object.fromEntries(HEROES.map((n) => [n, 0])),
  studied: [],
});

describe('Sigil Lock', () => {
  test('every lock starts shut and burning, owes the rolls it should, and hides what is unread', () => {
    for (let k = 0; k < 60; k++) {
      const act = ((k % 3) + 1) as ActNo;
      const l = buildLock(`l${k}`, act, HEROES);
      expect(isOpen(l)).toBe(false);
      expect(l.rings).toContain(0);
      const { cost, key } = solveLock(l.drags);
      expect(Math.floor(cost[key(l.rings)] / ROLL)).toBe(1);
      const v = view(l);
      expect(v.rings.filter((r) => !r.drags)).toHaveLength(TUNING.PUZZLE.LOCK.UNREAD[act]);
      v.rings.forEach((r, i) => expect(ringAt(l, r.square)).toBe(i));
      expect(new Set(v.reach).size).toBe(l.rings.length);
      expect(new Set(Object.values(l.at)).size).toBe(4);
    }
  });

  test('a turn drags its rings along; it is free unless something burning moves', () => {
    const l = lock([3, 2, 0]);
    tryRing(l, 'Wren', 'right', sq(l, 0), noRoll);
    expect(l.rings).toEqual([4, 3, 0]);
    // The middle ring drags the burning outer one.
    expect(wouldBurn(view(l), 1, 1)).toBe('yes');
    expect(tryRing(l, 'Wren', 'left', sq(l, 1), die(15)).hurtPct).toBe(0);
    expect(l.rings).toEqual([4, 2, 1]);
  });

  test('a burn still turns the rings; a 1 makes one that was not moving slip too', () => {
    const l = lock([3, 2, 0]);
    expect(tryRing(l, 'Wren', 'left', sq(l, 1), die(4)).hurtPct).toBe(spikePct(0));
    expect(l.rings).toEqual([3, 1, 1]);
    const worst = lock([3, 2, 0]);
    tryRing(worst, 'Wren', 'left', sq(worst, 1), die(1, 30, 5));
    expect(worst.rings.slice(1)).toEqual([1, 1]);
    expect([2, 4]).toContain(worst.rings[0]);
  });

  test('a held ring sits out one turn', () => {
    const l = lock([3, 2, 0]);
    tryRing(l, 'Bram', 'hold', sq(l, 2), die(15));
    expect(lockRefusal(l, 'Bram', 'right', sq(l, 2), HEROES)).toMatch(/held/);
    expect(wouldBurn(view(l), 1, -1)).toBe('no');
    tryRing(l, 'Wren', 'left', sq(l, 1), noRoll);
    expect(l.rings).toEqual([3, 1, 0]);
    expect(l.held).toBeNull();
    expect(tryRing(l, 'Bram', 'hold', sq(l, 2), die(4)).hurtPct).toBe(dartPct);
    expect(l.held).toBeNull();
  });

  test('an unread ring says how many it drags, not which; a look or a turn tells', () => {
    const l = { ...lock([3, 2, 0]), known: [false, false, true] };
    expect(view(l).rings[1]).toMatchObject({ count: 1, drags: null });
    expect(wouldBurn(view(l), 1, 1)).toBe('maybe');
    expect(seemingTurn(view(l), 1, 1)).toEqual([[1, 1]]);
    tryRing(l, 'Piety', 'study', sq(l, 1), die(15));
    expect(view(l).rings[1].drags).toEqual([[2, -1]]);
    tryRing(l, 'Piety', 'left', sq(l, 0), noRoll);
    expect(view(l).rings[0].drags).toEqual([[1, 1]]);
  });

  test('the last sigil home opens it', () => {
    const l = lock([7, 7, 0]);
    expect(tryRing(l, 'Wren', 'right', sq(l, 0), noRoll).crossed).toBe(true);
    expect(isOpen(l)).toBe(true);
  });

  /* The careful party listens to what it does not know, then takes the best order of turns. The
   * middling one plans three turns ahead; the reckless one, only the next. Neither of those two
   * sees more than the board shows. */
  type Style = 'careful' | 'middling' | 'reckless';
  const play = (seed: string, act: ActNo, style: Style) => {
    const l = buildLock(seed, act, HEROES);
    let x = [...seed].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 2147483647, 7);
    const rand = () => (x = (x * 48271) % 2147483647) / 2147483647;
    let [hurt, rolls, turns] = [0, 0, 0];
    const go = (a: RingAct, ring: number) => {
      const e = tryRing(l, 'Wren', a, sq(l, ring), () => die(1 + Math.floor(rand() * 20), 2, 12)());
      hurt += e.hurtPct;
      if (e.roll) rolls++;
      turns++;
    };
    const { cost, key } = solveLock(l.drags);
    const away = (rings: number[]) => rings.reduce((n, k) => n + Math.min(k, 8 - k), 0);
    /** The best next turn, `deep` turns ahead, going by what is known. */
    const best = (rings: number[], deep: number): { s: number; ring: number; way: 1 | -1 } => {
      let top = { s: Infinity, ring: 0, way: 1 as 1 | -1 };
      l.rings.forEach((_, ring) => {
        for (const way of [1, -1] as const) {
          const next = [...rings];
          let burns = !l.known[ring] && rings.some((n, r) => r !== ring && n === 0);
          for (const [r, w] of [[ring, 1], ...(l.known[ring] ? l.drags[ring] : [])]) {
            burns ||= rings[r] === 0;
            next[r] = (next[r] + w * way + 8) % 8;
          }
          let s = burns ? (style === 'reckless' ? 0 : style === 'careful' ? ROLL : 2) : 0;
          if (style === 'careful') s += cost[key(next)] + (burns ? 0 : 1);
          else if (deep > 1 && !isOpen({ rings: next }))
            s += Math.min(away(next), best(next, deep - 1).s);
          else s += away(next);
          if ((s += rand() * 0.5) < top.s) top = { s, ring, way };
        }
      });
      return top;
    };
    if (style === 'careful') l.known.forEach((k, r) => k || go('study', r));
    while (!isOpen(l) && turns < 40) {
      const b = best(l.rings, style === 'middling' ? 3 : 1);
      // When nothing they know of helps, the answer is in a ring they have not read.
      const unread = l.known.indexOf(false);
      if (style === 'careful' && unread >= 0 && b.s > cost[key(l.rings)] + 0.5) go('right', unread);
      else go(b.way === 1 ? 'right' : 'left', b.ring);
    }
    return { hurt, rolls, turns, open: isOpen(l) ? 1 : 0 };
  };

  test('a careful party opens it, and thinking is much the cheaper way', () => {
    const N = 40;
    for (const act of [1, 2, 3] as const) {
      const mean = (style: Style) => {
        const runs = Array.from({ length: N }, (_, k) => play(`p${act}-${k}`, act, style));
        const avg = (k: keyof (typeof runs)[0]) => runs.reduce((a, r) => a + r[k], 0) / N;
        return { hurt: avg('hurt'), rolls: avg('rolls'), turns: avg('turns'), open: avg('open') };
      };
      const [careful, reckless] = [mean('careful'), mean('reckless')];
      if (process.env.LOCK_REPORT)
        console.log(act, JSON.stringify({ careful, middling: mean('middling'), reckless }));
      expect(careful.open).toBe(1);
      expect(careful.hurt).toBeLessThan(reckless.hurt * 0.65);
    }
  });
});
