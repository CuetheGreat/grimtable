import { describe, expect, test } from 'vitest';
import {
  buildTome,
  halfRead,
  quillOf,
  tomeRefusal,
  tomeView,
  traceTo,
  tryTome,
  type CursedTome,
  type PageState,
  type TomeAct,
} from '../../src/game/rooms/cursedTome';
import { dartPct, spikePct } from '../../src/game/rooms/pressureFloor';
import { TUNING } from '../../src/game/config/tuning';
import { die } from '../helpers/d20';
import { Seed } from '../../src/game/rng/seed';

const HEROES = ['Bram', 'Wren', 'Piety', 'Sable'];
const { WIDTH: W, HEIGHT: H, STROKES } = TUNING.PUZZLE.TOME;
const noRoll = () => {
  throw new Error('rolled for something free');
};
/** `S` the quill, `o` a rune, `#` a blot; the margin is added. */
const tome = (...rows: string[]): CursedTome => {
  const page = rows.flatMap((r): PageState[] => [
    'margin',
    ...[...r].map((c): PageState => (c === 'S' ? 'read' : c === 'o' ? 'rune' : 'blot')),
  ]);
  return {
    page,
    strokes: [[page.indexOf('read')]],
    scraped: [],
    at: { Bram: 0, Wren: 7, Piety: 14, Sable: 21 },
    danger: 0,
  };
};
const small = () => tome('Sooo##', '#o####', '#ooo##', '######', '######');

describe('Cursed Tome', () => {
  test('a page always owes at least the rolls it should', () => {
    for (let k = 0; k < 30; k++) {
      const act = ((k % 3) + 1) as 1 | 2 | 3;
      const t = buildTome(`t${k}`, act, HEROES);
      const left = t.page.flatMap((s, i) => (s === 'rune' || s === 'read' ? [i] : []));
      // One line covers at most one more of one shade than the other: the spare ones are the strokes.
      const odd = left.filter((i) => ((i % W) + Math.floor(i / W)) % 2).length;
      expect(left.length - 2 * odd).toBe(STROKES[act]);
      expect(t.page).toHaveLength(W * H);
      expect(halfRead(t)).toBe(false);
      expect(tomeRefusal(t, 'Bram', 'trace', quillOf(t), HEROES)).toBeTruthy();
    }
  });

  test('reading on is free, in straight runs, and never twice over the same rune', () => {
    const t = small();
    expect(traceTo(t, 4)).toEqual([2, 3, 4]);
    expect(tomeRefusal(t, 'Wren', 'trace', 5, HEROES)).toBeTruthy(); // a blot
    expect(tomeRefusal(t, 'Wren', 'trace', 9, HEROES)).toBeTruthy(); // round a corner
    tryTome(t, 'Wren', 'trace', 2, HEROES, noRoll);
    const e = tryTome(t, 'Bram', 'trace', 16, HEROES, noRoll);
    expect(e.path).toEqual([0, 2, 9, 16]);
    expect(e.others).toEqual([{ id: 'Wren', path: [2, 7] }]); // one quill, one reader
    expect(tomeRefusal(t, 'Bram', 'trace', 9, HEROES)).toBeTruthy();
    expect(t.strokes).toEqual([[1, 2, 9, 16]]);
  });

  test('lifting the quill gets there either way; failing shakes whoever did it', () => {
    const t = small();
    tryTome(t, 'Wren', 'trace', 4, HEROES, noRoll);
    expect(tryTome(t, 'Wren', 'leap', 9, HEROES, die(3)).hurtPct).toBe(spikePct(0));
    expect(t).toMatchObject({ shaken: 'Wren', danger: 1, strokes: [[1, 2, 3, 4], [9]] });
    tryTome(t, 'Bram', 'trace', 16, HEROES, noRoll);
    expect(t.shaken).toBe('Wren'); // reading on is not facing it
    expect(halfRead(t)).toBe(true);
    expect(tryTome(t, 'Bram', 'trace', 18, HEROES, noRoll).crossed).toBe(true);
    expect(t.at).toEqual({ Bram: 0, Wren: 7, Piety: 14, Sable: 21 });
    const alone = small();
    tryTome(alone, 'Wren', 'leap', 9, ['Wren'], die(1));
    expect(alone).toMatchObject({ shaken: undefined, danger: 2 });
  });

  test('a scraped blot can be crossed, again and again', () => {
    const t = small();
    expect(tryTome(t, 'Piety', 'scrape', 8, HEROES, die(3)).hurtPct).toBe(dartPct);
    expect(tomeRefusal(t, 'Bram', 'scrape', 8, HEROES)).toMatch(/shift/);
    tryTome(t, 'Bram', 'scrape', 10, HEROES, die(15));
    expect(t.shaken).toBeUndefined();
    tryTome(t, 'Wren', 'trace', 3, HEROES, noRoll);
    tryTome(t, 'Wren', 'trace', 17, HEROES, noRoll);
    expect(quillOf(t)).toBe(17);
    expect(t.page[10]).toBe('clean');
    expect(traceTo(t, 10)).toEqual([10]);
  });

  test('taking it back gives up what was read since, and only that', () => {
    const t = small();
    tryTome(t, 'Wren', 'trace', 4, HEROES, noRoll);
    tryTome(t, 'Wren', 'unsay', 2, HEROES, die(3));
    expect(quillOf(t)).toBe(4);
    tryTome(t, 'Bram', 'unsay', 2, HEROES, die(15));
    expect(quillOf(t)).toBe(2);
    expect([t.page[2], t.page[3], t.page[4]]).toEqual(['read', 'rune', 'rune']);
    expect(tomeRefusal(t, 'Bram', 'unsay', 2, HEROES)).toBeTruthy();
    expect(tomeView(t, []).reach).toContain(3);
  });

  /* Every stroke is the best of so many tries at reading the rest of the page; one try is somebody
   * who just reads on until they cannot. */
  const near = (i: number) =>
    [i - 1, i + 1, i - W, i + W].filter(
      (n) => n >= 0 && n < W * H && Math.abs((n % W) - (i % W)) <= 1,
    );
  const play = (seed: string, act: 1 | 2 | 3, tries: number) => {
    const t = buildTome(seed, act, HEROES);
    const dice = new Seed(`${seed}:dice`);
    const rand = () => dice.nextFloat();
    let hurt = 0;
    let leaps = 0;
    /** Read on from `from` until stuck, then from somewhere else, until all is read. */
    const guess = (from: number) => {
      const left = new Set(t.page.flatMap((s, i) => (s === 'rune' ? [i] : [])));
      left.delete(from);
      const strokes = [[from]];
      const room = (n: number) => near(n).filter((m) => left.has(m)).length;
      while (left.size) {
        const line = strokes.at(-1)!;
        const next = near(line.at(-1)!).filter((n) => left.has(n));
        const pool = next.length ? next : [...left];
        const to =
          tries > 1 && rand() < 0.8
            ? pool.reduce((a, b) => (room(b) < room(a) ? b : a))
            : pool[Math.floor(rand() * pool.length)];
        if (next.length) line.push(to);
        else strokes.push([to]);
        left.delete(to);
      }
      return strokes;
    };
    const go = (a: TomeAct, i: number) => {
      const who = HEROES.find((h) => h !== t.shaken)!;
      hurt += tryTome(t, who, a, i, HEROES, () =>
        die(1 + Math.floor(rand() * 20), 5, 15)(),
      ).hurtPct;
    };
    let best = Array.from({ length: tries }, () => guess(quillOf(t))).reduce((a, b) =>
      b.length < a.length ? b : a,
    );
    best.forEach((line, k) => {
      if (k) {
        leaps++;
        go('leap', line[0]);
      }
      for (const i of line.slice(1)) go('trace', i);
    });
    return { hurt, leaps, open: t.last!.crossed ? 1 : 0 };
  };

  test('planning the line costs much less than reading on and seeing', () => {
    const N = 40;
    for (const act of [1, 2, 3] as const) {
      const mean = (tries: number) => {
        const runs = Array.from({ length: N }, (_, k) => play(`p${act}-${k}`, act, tries));
        const avg = (k: 'hurt' | 'leaps' | 'open') => runs.reduce((a, r) => a + r[k], 0) / N;
        return { hurt: avg('hurt'), leaps: avg('leaps'), open: avg('open') };
      };
      const [careful, middling, reckless] = [mean(24), mean(3), mean(1)];
      if (process.env.PUZZLE_REPORT)
        console.log('tome', act, JSON.stringify({ careful, middling, reckless }));
      expect(careful.open).toBe(1);
      expect(careful.leaps).toBeGreaterThanOrEqual(STROKES[act] - 1);
      expect(careful.hurt).toBeLessThan(reckless.hurt * 0.65);
    }
  });
});
