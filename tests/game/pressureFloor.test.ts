import { describe, expect, test } from 'vitest';
import {
  buildFloor,
  dartPct,
  floorView,
  neighbours,
  reachOf,
  refusal,
  spikePct,
  tryPlate,
  type PlateAct,
  type PressureFloor,
} from '../../src/game/rooms/pressureFloor';
import type { CheckResultView } from '../../src/game/rooms/skillCheck';
import { TUNING } from '../../src/game/config/tuning';
import { deduce } from '../helpers/floorSolver';

const HEROES = ['Bram', 'Wren', 'Piety', 'Sable'];
const { WIDTH: W } = TUNING.PUZZLE.FLOOR;

const die =
  (natural: number, mod = 3, dc = 12) =>
  (): CheckResultView => ({
    who: '',
    ability: 'dex',
    proficient: false,
    dc,
    roll: {
      rolls: [natural],
      chosen: natural,
      modifier: mod,
      total: natural + mod,
      mode: 'normal',
      isCriticalHit: natural === 20,
      isCriticalMiss: natural === 1,
    },
    success: natural + mod >= dc,
  });
const noRoll = () => {
  throw new Error('rolled for a safe plate');
};
const view = (f: PressureFloor) => floorView(f, []);
/** A floor with a trap in reach, and that trap. */
const withTrap = () => {
  for (let s = 0; ; s++) {
    const f = buildFloor(`t${s}`, 2, HEROES);
    const trap = reachOf(f).find(
      (i) => f.traps.has(i) && neighbours(i).filter((n) => !f.traps.has(n) && n % W > 0).length > 2,
    );
    if (trap != null) return { f, trap };
  }
};

describe('Pressure Floor', () => {
  test('every floor opens with a plate that can be proved safe, and the view hides the traps', () => {
    for (let s = 0; s < 60; s++) {
      const f = buildFloor(`k${s}`, ((s % 3) + 1) as 1 | 2 | 3, HEROES);
      expect([...deduce(view(f)).values()]).toContain(0);
      expect(JSON.stringify(view(f))).not.toMatch(/"trap"|"safe"/);
    }
  });

  test('a safe plate never rolls, whatever is tried on it', () => {
    for (const act of ['step', 'brace'] as const) {
      const { f } = withTrap();
      const safe = reachOf(f).find((i) => !f.traps.has(i))!;
      const e = tryPlate(f, 'Bram', act, safe, noRoll);
      expect(e.roll).toBeUndefined();
      expect(f.plates[safe]).toBe('open');
      expect(f.at.Bram).toBe(safe);
      expect(f.holding).toEqual([]);
    }
  });

  test('a failed leap hurts, raises the danger and drops plates; a made one only springs the trap', () => {
    const bad = withTrap();
    const e = tryPlate(bad.f, 'Sable', 'step', bad.trap, die(4));
    expect(e.hurtPct).toBe(spikePct(0));
    expect(bad.f.danger).toBe(1);
    expect(spikePct(1)).toBeGreaterThan(spikePct(0));
    expect(bad.f.plates.filter((s) => s === 'broken').length).toBeGreaterThan(0);
    expect(bad.f.at.Sable).not.toBe(bad.trap);

    const good = withTrap();
    expect(tryPlate(good.f, 'Sable', 'step', good.trap, die(15)).hurtPct).toBe(0);
    expect([good.f.danger, good.f.plates[good.trap]]).toEqual([0, 'sprung']);
  });

  test('a 20 beats any DC and shows the next row; a 1 fails any DC and costs double danger', () => {
    const lucky = withTrap();
    tryPlate(lucky.f, 'Sable', 'step', lucky.trap, die(20, 0, 30));
    const next = lucky.f.plates.filter((_, i) => i % W === (lucky.trap % W) + 1);
    expect(next).not.toContain('hidden');

    const cursed = withTrap();
    expect(tryPlate(cursed.f, 'Sable', 'step', cursed.trap, die(1, 30, 5)).hurtPct).toBeGreaterThan(
      0,
    );
    expect(cursed.f.danger).toBe(2);
  });

  test('a held plate can be crossed, ties up its holder, and never the last free hero', () => {
    const { f, trap } = withTrap();
    tryPlate(f, 'Bram', 'brace', trap, die(15));
    expect(view(f).plates[trap]).toMatchObject({ state: 'held' });
    expect(f.holding).toEqual(['Bram']);
    const free = HEROES.slice(1);
    const next = reachOf(f)[0];
    expect(refusal(f, 'Bram', 'step', next, free)).toMatch(/cannot act/);
    expect(refusal(f, 'Wren', 'brace', next, ['Wren'])).toMatch(/nobody/);
    expect(refusal(f, 'Wren', 'step', next, free)).toBeNull();
  });

  test('studying settles a plate, once; failing it costs a dart and raises the danger', () => {
    const { f, trap } = withTrap();
    expect(tryPlate(f, 'Wren', 'study', trap, die(4)).hurtPct).toBe(dartPct);
    expect([f.plates[trap], f.danger]).toEqual(['hidden', 1]);
    expect(refusal(f, 'Piety', 'study', trap, HEROES)).toMatch(/nothing more/);
    const again = withTrap();
    tryPlate(again.f, 'Wren', 'study', again.trap, die(15));
    expect(again.f.plates[again.trap]).toBe('trap');
  });

  test('walking over to study a plate never ends inside another hero', () => {
    const g = buildFloor('shared', 1, ['Bram', 'Wren']);
    g.at.Bram = 32; // the far corner: the nearest way to this plate is where Wren stands
    g.at.Wren = 16;
    tryPlate(g, 'Bram', 'study', 9, die(4));
    expect(g.at.Bram).not.toBe(g.at.Wren);
  });

  /* Two players on the same floors, at 55% for every roll. */
  const play = (seed: string, act: 1 | 2 | 3, careful: boolean) => {
    const f = buildFloor(seed, act, HEROES);
    let x = [...seed].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 2147483647, 7);
    const d20 = () => ((x = (x * 48271) % 2147483647) % 20) + 1;
    let [hurt, rolls] = [0, 0];
    const go = (act: PlateAct, i: number, who: string) => {
      const e = tryPlate(f, who, act, i, () => die(d20(), 2, 12)());
      hurt += e.hurtPct;
      if (e.roll) rolls++;
    };
    for (let n = 0; n < 80 && !f.last?.crossed; n++) {
      const reach = reachOf(f);
      const who = HEROES[n % 4];
      expect(reach.length).toBeGreaterThan(0);
      const far = (a: number, b: number) => (b % W) - (a % W);
      if (!careful) go('step', reach.filter((i) => f.plates[i] !== 'trap').sort(far)[0], who);
      else {
        const odds = deduce(view(f));
        const sure = reach.filter((i) => odds.get(i) === 0).sort(far);
        const unsure = reach
          .filter((i) => odds.get(i)! < 1)
          .sort((a, b) => odds.get(a)! - odds.get(b)! || far(a, b));
        const look = unsure.find((i) => !f.studied.includes(i) && f.plates[i] === 'hidden');
        if (sure.length) go('step', sure[0], who);
        else if (look != null && odds.get(look)! > 0.25) go('study', look, who);
        else go('step', unsure[0], who);
      }
    }
    expect(f.last?.crossed).toBe(true);
    return { hurt, rolls };
  };

  test('both a careful and a reckless party get across, and thinking is much the cheaper way', () => {
    const N = 150;
    for (const act of [1, 2, 3] as const) {
      const mean = (careful: boolean) => {
        const runs = Array.from({ length: N }, (_, s) => play(`p${act}-${s}`, act, careful));
        const avg = (k: 'hurt' | 'rolls') => runs.reduce((a, r) => a + r[k], 0) / N;
        return { hurt: avg('hurt'), rolls: avg('rolls') };
      };
      const [careful, reckless] = [mean(true), mean(false)];
      if (process.env.FLOOR_REPORT) console.log(act, { careful, reckless });
      expect(careful.hurt).toBeLessThan(reckless.hurt / 2);
    }
  });
});
