import { describe, expect, test } from 'vitest';
import {
  FACES,
  buildFaces,
  faceRefusal,
  facesView,
  halfAnswered,
  holds,
  tryFace,
  worlds,
  type FaceAct,
  type StoneFaces,
} from '../../src/game/rooms/stoneFaces';
import { dartPct, spikePct } from '../../src/game/rooms/pressureFloor';
import { TUNING } from '../../src/game/config/tuning';
import { die } from '../helpers/d20';
import { Seed } from '../../src/game/rng/seed';

const HEROES = ['Bram', 'Wren', 'Piety', 'Sable'];
const W = 9;
const noRoll = () => {
  throw new Error('rolled for something free');
};
/** The Stag keeps the door; the Owl and the Wolf lie; the Bear has not spoken. */
const door = (over: Partial<StoneFaces> = {}): StoneFaces => ({
  keeper: 2,
  liars: [0, 5],
  claims: [
    { kind: 'keeper', of: 2, is: false },
    { kind: 'liar', of: 0, is: true },
    { kind: 'side', above: false },
    { kind: 'either', of: 1, or: 2 },
    { kind: 'liar', of: 5, is: true },
    { kind: 'keeper', of: 5, is: true },
  ],
  spoken: [true, true, true, false, true, true],
  known: [null, null, null, null, null, null],
  wrong: [],
  asked: [],
  studied: [],
  danger: 0,
  at: { Bram: 8, Wren: 17, Piety: 26, Sable: 35 },
  open: false,
  ...over,
});

describe('Riddle Door', () => {
  test('what they say is enough to find the keeper, but never at first', () => {
    for (let k = 0; k < 90; k++) {
      const act = ((k % 3) + 1) as 1 | 2 | 3;
      const s = buildFaces(`f${k}`, act, HEROES);
      const n = TUNING.PUZZLE.FACES.LIARS[act];
      expect(new Set(s.liars).size).toBe(n);
      s.claims.forEach((c, f) => expect(holds(c, f, s)).toBe(!s.liars.includes(f)));
      const first = new Set(worlds(s, n).map((w) => w.keeper));
      expect(first.size).toBeGreaterThan(1);
      expect(first).toContain(s.keeper);
      const after = worlds({ ...s, spoken: FACES.map(() => true) }, n);
      expect(new Set(after.map((w) => w.keeper))).toEqual(new Set([s.keeper]));
      expect(halfAnswered(s)).toBe(false);
      const v = facesView(s, []);
      expect(v.keeper).toBeNull();
      expect(JSON.stringify(v.faces.filter((x) => !x.words))).not.toMatch(/door|lies/);
    }
  });

  test('the right name takes no roll; a wrong one is answered, and roars', () => {
    const s = door();
    expect(tryFace(s, 'Bram', 'name', 1 * W, die(4)).hurtPct).toBe(spikePct(0));
    expect(s.wrong).toEqual([1]);
    expect(faceRefusal(s, 'Bram', 'name', 1 * W, HEROES)).toMatch(/said no/);
    expect(tryFace(s, 'Bram', 'name', 3 * W, die(20)).hurtPct).toBe(0);
    expect(s.known[0]).toBe('false');
    expect(tryFace(s, 'Bram', 'name', 2 * W, noRoll).crossed).toBe(true);
    expect(facesView(s, []).keeper).toBe(2);
  });

  test('a silent face can be asked once, and any face read once', () => {
    const s = door();
    expect(facesView(s, []).faces[3].words).toBeNull();
    expect(tryFace(s, 'Wren', 'ask', 3 * W, die(15)).text).toMatch(/fox or the stag/i);
    expect(facesView(s, []).faces[3].words).toBe('It is the Fox or the Stag.');
    tryFace(s, 'Piety', 'read', 0, die(20));
    expect(s.known).toEqual(['false', 'true', null, null, null, null]);
    expect(tryFace(s, 'Piety', 'read', 4 * W, die(3)).hurtPct).toBe(dartPct);
    expect(faceRefusal(s, 'Wren', 'read', 4 * W, HEROES)).toMatch(/nothing more/);
    const mute = door();
    tryFace(mute, 'Wren', 'ask', 3 * W, die(1));
    expect(mute.last!.hurtPct).toBe(2 * dartPct);
    expect(faceRefusal(mute, 'Wren', 'ask', 3 * W, HEROES)).toMatch(/not be asked/);
  });

  test('refuses what is not there', () => {
    const s = door();
    expect(faceRefusal(s, 'Bram', 'name', 4, HEROES)).toBeTruthy();
    expect(faceRefusal(s, 'Bram', 'name', 6 * W, HEROES)).toBeTruthy();
    expect(faceRefusal(s, 'Bram', 'ask', 0, HEROES)).toBeTruthy();
    expect(faceRefusal(s, 'Nobody', 'read', 0, HEROES)).toBeTruthy();
  });

  /* The careful party names nobody while there is something left to ask or read; the middling one
   * names whoever still fits what was said at first; the reckless one names anybody. */
  type Style = 'careful' | 'middling' | 'reckless';
  const play = (seed: string, act: 1 | 2 | 3, style: Style) => {
    const s = buildFaces(seed, act, HEROES);
    const dice = new Seed(`${seed}:dice`);
    const rand = () => dice.nextFloat();
    let hurt = 0;
    let names = 0;
    const roll = () => die(1 + Math.floor(rand() * 20), 5, 15)();
    while (!s.open) {
      const fits = style === 'reckless' ? [] : worlds(s, s.liars.length);
      const share = FACES.map((_, f) => fits.filter((w) => w.keeper === f).length);
      const sure = share.filter(Boolean).length === 1;
      let go: [FaceAct, number] | null = null;
      if (style === 'careful' && !sure) {
        const ask = FACES.findIndex((_, f) => !faceRefusal(s, 'Wren', 'ask', f * W, HEROES));
        const split = (f: number) =>
          Math.abs(fits.filter((w) => w.liars.includes(f)).length / fits.length - 0.5);
        const read = FACES.map((_, f) => f)
          .filter((f) => !faceRefusal(s, 'Wren', 'read', f * W, HEROES))
          .sort((a, b) => split(a) - split(b))[0];
        if (ask >= 0) go = ['ask', ask];
        else if (read != null && split(read) < 0.4) go = ['read', read];
      }
      if (!go) {
        const left = FACES.map((_, f) => f)
          .filter((f) => !s.wrong.includes(f))
          .sort(() => rand() - 0.5);
        go = ['name', left.reduce((a, b) => (share[b] > share[a] ? b : a))];
        names++;
      }
      hurt += tryFace(s, 'Wren', go[0], go[1] * W, roll).hurtPct;
    }
    return { hurt, names };
  };

  test('working it out is much the cheaper way', () => {
    const N = 80;
    for (const act of [1, 2, 3] as const) {
      const mean = (style: Style) => {
        const runs = Array.from({ length: N }, (_, k) => play(`p${act}-${k}`, act, style));
        const avg = (k: 'hurt' | 'names') => runs.reduce((a, r) => a + r[k], 0) / N;
        return { hurt: avg('hurt'), names: avg('names') };
      };
      const [careful, middling, reckless] = [mean('careful'), mean('middling'), mean('reckless')];
      if (process.env.PUZZLE_REPORT)
        console.log('faces', act, JSON.stringify({ careful, middling, reckless }));
      expect(careful.hurt).toBeLessThan(reckless.hurt * 0.65);
    }
  });
});
