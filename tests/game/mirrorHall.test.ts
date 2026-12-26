import { describe, expect, test } from 'vitest';
import {
  buildHall,
  hallView,
  isLit,
  lightOf,
  mirrorRefusal,
  tryMirror,
  waysThrough,
  type HallView,
  type Lean,
  type MirrorAct,
  type MirrorHall,
} from '../../src/game/rooms/mirrorHall';
import { dartPct, spikePct } from '../../src/game/rooms/pressureFloor';
import { TUNING } from '../../src/game/config/tuning';
import { die } from '../helpers/d20';

const HEROES = ['Bram', 'Wren', 'Piety', 'Sable'];
const { WIDTH: W } = TUNING.PUZZLE.HALL;
type Act = 1 | 2 | 3;
const noRoll = () => {
  throw new Error('rolled for a dark mirror');
};
const view = (h: MirrorHall) => hallView(h, []);
const lit = (h: MirrorHall) => [...h.mirrors.keys()].filter((i) => isLit(h, i));
const dark = (h: MirrorHall) => [...h.mirrors.keys()].filter((i) => !isLit(h, i));

describe('Hall of Mirrors', () => {
  test('every hall starts shut, can be opened, and does not give false glass away', () => {
    for (let s = 0; s < 150; s++) {
      const act = ((s % 3) + 1) as Act;
      const h = buildHall(`h${s}`, act, HEROES);
      expect(lightOf(h).open).toBe(false);
      expect(lit(h).length).toBeGreaterThan(0); // there is always a first turn that matters
      const ways = waysThrough(h, new Set(h.mirrors.keys()));
      expect(ways.length).toBeGreaterThan(0);
      for (const w of ways) expect(w.size).toBeGreaterThanOrEqual(TUNING.PUZZLE.HALL.BENDS[act]);
      // Setting any way through really does open it.
      for (const [i, l] of ways[0]) h.mirrors.get(i)!.lean = l;
      expect(lightOf(h).open).toBe(true);
      expect(new Set(Object.values(h.at)).size).toBe(4);

      const v = view(buildHall(`h${s}`, act, HEROES));
      for (const m of v.mirrors) if (m.lit) expect(m.state).not.toBe('unsure');
      // A count is shown only where it leaves something to work out.
      v.unfound.forEach((n, y) => {
        const unsure = v.mirrors.filter(
          (m) => m.state === 'unsure' && Math.floor(m.square / W) === y,
        );
        if (n == null) expect(unsure).toHaveLength(0);
        else expect(n > 0 && n < unsure.length).toBe(true);
      });
      expect(JSON.stringify(v)).not.toMatch(/"false":|"known"/);
    }
  });

  test('a dark mirror turns for nothing and moves no light; a lit one is rolled for', () => {
    const h = buildHall('dark', 2, HEROES);
    const before = lightOf(h).beam;
    const [i] = dark(h);
    const was = view(h).mirrors.find((m) => m.square === i)!.lean;
    expect(tryMirror(h, 'Wren', 'turn', i, noRoll).roll).toBeUndefined();
    expect(view(h).mirrors.find((m) => m.square === i)).toMatchObject({ state: 'unsure' });
    expect(view(h).mirrors.find((m) => m.square === i)!.lean).not.toBe(was);
    expect(lightOf(h).beam).toEqual(before);

    expect(tryMirror(h, 'Sable', 'turn', lit(h)[0], die(15)).hurtPct).toBe(0);
    expect(lightOf(h).beam).not.toEqual(before);
    expect(h.danger).toBe(0);
  });

  test('a burn still turns the mirror, but swings a dark one and makes the next burn worse', () => {
    const h = buildHall('burn', 2, HEROES);
    const i = lit(h)[0];
    const was = h.mirrors.get(i)!.lean;
    const e = tryMirror(h, 'Sable', 'turn', i, die(4));
    expect(e.hurtPct).toBe(spikePct(0));
    expect(h.mirrors.get(i)!.lean).not.toBe(was);
    expect(e.swung).toHaveLength(1);
    expect(e.swung.some((k) => isLit(h, k))).toBe(false);
    expect(h.danger).toBe(1);
    const again = tryMirror(h, 'Sable', 'turn', i, die(1, 30, 5)); // a 1 fails any DC
    expect(again.hurtPct).toBe(spikePct(1));
    expect(again.swung).toHaveLength(2);
    expect(h.danger).toBe(3);
  });

  test('a look settles one mirror, once; a 20 settles the row; a slip costs a little', () => {
    const h = buildHall('look', 3, HEROES);
    const [i, j] = view(h)
      .mirrors.filter((m) => m.state === 'unsure')
      .map((m) => m.square);
    expect(tryMirror(h, 'Piety', 'study', i, die(4)).hurtPct).toBe(dartPct);
    expect(view(h).mirrors.find((m) => m.square === i)!.state).toBe('unsure');
    expect(mirrorRefusal(h, 'Wren', 'study', i, HEROES)).toMatch(/nothing more/);
    tryMirror(h, 'Piety', 'study', j, die(20, 0, 30));
    const y = Math.floor(j / W);
    expect(view(h).unfound[y]).toBeNull();
    expect(mirrorRefusal(h, 'Wren', 'study', j, HEROES)).toMatch(/already known/);
  });

  test('a mirror can be smashed unless the light needs it', () => {
    let [spare, needed] = [0, 0];
    for (let s = 0; s < 40; s++) {
      const h = buildHall(`s${s}`, 1, HEROES);
      for (const i of [...h.mirrors.keys()]) {
        if (mirrorRefusal(h, 'Bram', 'smash', i, HEROES)) needed++;
        else {
          tryMirror(h, 'Bram', 'smash', i, die(15));
          expect(h.mirrors.has(i)).toBe(false);
          spare++;
          if (h.last!.crossed) break;
        }
        expect(waysThrough(h, new Set(h.mirrors.keys())).length).toBeGreaterThan(0);
      }
    }
    expect(Math.min(spare, needed)).toBeGreaterThan(10);
  });

  /* Two players in the same halls, at 55% for every roll, seeing only what the board shows. */
  const lies = (v: HallView, i: number) => {
    const y = Math.floor(i / W);
    const unsure = v.mirrors.filter((m) => m.state === 'unsure' && Math.floor(m.square / W) === y);
    return unsure.some((m) => m.square === i) ? v.unfound[y]! / unsure.length : 0;
  };
  const play = (seed: string, act: Act, careful: boolean) => {
    const h = buildHall(seed, act, HEROES);
    let x = [...seed].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 2147483647, 7);
    const d20 = () => ((x = (x * 48271) % 2147483647) % 20) + 1;
    let [hurt, rolls] = [0, 0];
    const go = (a: MirrorAct, i: number) => {
      const e = tryMirror(h, HEROES[rolls % 4], a, i, () => die(d20(), 2, 12)());
      hurt += e.hurtPct;
      if (e.roll) rolls++;
    };
    for (let n = 0; n < 60 && !h.last?.crossed; n++) {
      const v = view(h);
      const look = new Map(v.mirrors.map((m) => [m.square, m]));
      const ways = waysThrough(h, new Set(look.keys()));
      const sure = (w: Map<number, Lean>) =>
        [...w.keys()].reduce((p, i) => p * Math.max(lies(v, i), 1 - lies(v, i)), 1);
      /** Whether `i` leans, as far as anyone can tell, the way `w` wants. */
      const right = (i: number, l: Lean) =>
        careful && lies(v, i) > 0.5 ? look.get(i)!.lean !== l : look.get(i)!.lean === l;
      const way = careful
        ? ways.sort((a, b) => sure(b) - sure(a) || a.size - b.size)[0]
        : ways.sort((a, b) => a.size - b.size)[0];
      if (careful) for (const [i, l] of way) if (!look.get(i)!.lit && !right(i, l)) go('turn', i);
      const wrong = [...way].find(([i, l]) => look.get(i)!.lit && !right(i, l));
      expect(wrong).toBeDefined();
      go('turn', wrong![0]);
    }
    expect(h.last?.crossed).toBe(true);
    return { hurt, rolls };
  };

  test('both a careful and a reckless party open the door, and thinking is much the cheaper way', () => {
    const N = 150;
    for (const act of [1, 2, 3] as const) {
      const mean = (careful: boolean) => {
        const runs = Array.from({ length: N }, (_, s) => play(`p${act}-${s}`, act, careful));
        const avg = (k: 'hurt' | 'rolls') => runs.reduce((a, r) => a + r[k], 0) / N;
        return { hurt: avg('hurt'), rolls: avg('rolls') };
      };
      const [careful, reckless] = [mean(true), mean(false)];
      if (process.env.HALL_REPORT) console.log(act, { careful, reckless });
      expect(careful.hurt).toBeLessThan(reckless.hurt * 0.65);
    }
  });
});
