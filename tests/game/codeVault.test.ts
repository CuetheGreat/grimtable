import { describe, expect, test } from 'vitest';
import {
  DIALS,
  buildVault,
  factOf,
  halfCracked,
  score,
  tryVault,
  vaultRefusal,
  vaultView,
  type CodeVault,
  type SetAct,
  type VaultAct,
} from '../../src/game/rooms/codeVault';
import { dartPct, spikePct } from '../../src/game/rooms/pressureFloor';
import { TUNING } from '../../src/game/config/tuning';
import { die } from '../helpers/d20';

const HEROES = ['Bram', 'Wren', 'Piety', 'Sable'];
const LEVER = 6;
type ActNo = 1 | 2 | 3;
const noRoll = () => {
  throw new Error('rolled for something free');
};
const vault = (over: Partial<CodeVault> = {}): CodeVault => ({
  code: [0, 1, 2, 3],
  glyphs: 5,
  dials: [1, 0, 4, 3],
  locked: [false, false, false, false],
  facts: [],
  felt: [],
  studied: [],
  pulls: [],
  at: Object.fromEntries(HEROES.map((n, k) => [n, (k + 1) * 7])),
  open: false,
  ...over,
});

describe('Code vault', () => {
  test('every vault starts shut, with true marks on the wall; a key sets one dial', () => {
    for (let k = 0; k < 90; k++) {
      const v = buildVault(`v${k}`, ((k % 3) + 1) as ActNo, HEROES, k % 2 === 0);
      expect(new Set(v.code).size).toBe(DIALS);
      expect(new Set(v.dials).size).toBe(DIALS);
      expect(v.dials).not.toEqual(v.code);
      expect(v.pulls).toHaveLength(TUNING.PUZZLE.VAULT.MARKS);
      for (const p of v.pulls) expect(p).toMatchObject(score(p.dials, v.code));
      expect(v.locked.filter(Boolean)).toHaveLength(k % 2 === 0 ? 1 : 0);
      v.locked.forEach((l, d) => l && expect(v.dials[d]).toBe(v.code[d]));
      expect(vaultView(v, [])).not.toHaveProperty('code');
      expect(halfCracked(v)).toBe(false); // somebody else's pulls earn nothing
    }
  });

  test('setting a dial is free, and a glyph already on another dial trades places', () => {
    const v = vault();
    tryVault(v, 'Wren', 'set0', 1, noRoll);
    expect(v.dials).toEqual([0, 1, 4, 3]);
    tryVault(v, 'Wren', 'set2', 3, noRoll);
    expect(v.dials).toEqual([0, 1, 2, 3]);
    expect(tryVault(v, 'Wren', 'pull', LEVER, noRoll).crossed).toBe(true);
    expect(v.open).toBe(true);
  });

  test('a wrong pull always answers; the roll is for the blades', () => {
    const v = vault();
    expect(tryVault(v, 'Wren', 'pull', LEVER, die(4)).hurtPct).toBe(spikePct(0));
    expect(v.pulls).toEqual([{ dials: [1, 0, 4, 3], placed: 1, elsewhere: 2 }]);
    expect(vaultRefusal(v, 'Wren', 'pull', LEVER, HEROES)).toMatch(/tried/);
    tryVault(v, 'Wren', 'set2', 3, noRoll);
    expect(v.pulls[0].dials).toEqual([1, 0, 4, 3]); // the ledger does not turn with the dials
    expect(tryVault(v, 'Wren', 'pull', LEVER, die(1)).hurtPct).toBe(2 * spikePct(0));
    expect(halfCracked(v)).toBe(true);
  });

  test('a 20 on the lever drops a dial home', () => {
    const v = vault();
    expect(tryVault(v, 'Wren', 'pull', LEVER, die(20)).hurtPct).toBe(0);
    expect(v.dials).toEqual([0, 1, 4, 3]);
    expect(v.locked).toEqual([true, false, false, false]);
    expect(vaultRefusal(v, 'Wren', 'set1', 1, HEROES)).toMatch(/for good/);
    expect(vaultRefusal(v, 'Wren', 'set0', 2, HEROES)).toMatch(/another dial/);
  });

  test('feeling a dial settles its glyph there; studying it says if the code has it', () => {
    const v = vault();
    tryVault(v, 'Wren', 'feel', 1, die(15));
    expect(factOf(v, 0, 1)).toBe('no');
    expect(factOf(v, 1, 1)).toBeNull();
    tryVault(v, 'Wren', 'feel', 4, die(15));
    expect(v.locked[3]).toBe(true);
    tryVault(v, 'Piety', 'study', 3, die(15));
    expect(factOf(v, 0, 4)).toBe('no');
    tryVault(v, 'Piety', 'study', 2, die(15));
    expect(factOf(v, 2, 0)).toBe('in');
    expect(vaultRefusal(v, 'Wren', 'feel', 1, HEROES)).toMatch(/nothing more/);
    const miss = vault();
    expect(tryVault(miss, 'Wren', 'feel', 1, die(4)).hurtPct).toBe(dartPct);
    expect(miss.facts).toEqual([]);
  });

  test('refuses what is not there', () => {
    const v = vault();
    const no = (act: VaultAct, square: number) => vaultRefusal(v, 'Wren', act, square, HEROES);
    expect(no('pull', 1)).toBeTruthy();
    expect(no('feel', LEVER)).toBeTruthy();
    expect(no('set5', 1)).toMatch(/no such/);
    expect(no('set1', 1)).toMatch(/already/);
    expect(vaultRefusal(v, 'Nobody', 'pull', LEVER, HEROES)).toBeTruthy();
  });

  /* The careful party only pulls codes that fit every line on the floor, feeling first for what it
   * cannot tell apart. The middling one checks its code against the newest line alone; the
   * reckless one, against nothing. */
  type Style = 'careful' | 'pulls' | 'middling' | 'reckless';
  const play = (seed: string, act: ActNo, key: boolean, style: Style) => {
    const v = buildVault(seed, act, HEROES, key);
    let x = [...seed].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 2147483647, 7);
    const rand = () => (x = (x * 48271) % 2147483647) / 2147483647;
    const G = Array.from({ length: v.glyphs }, (_, g) => g);
    const all = G.flatMap((a) => G.flatMap((b) => G.flatMap((c) => G.map((d) => [a, b, c, d]))))
      .filter((c) => new Set(c).size === DIALS)
      .sort(() => rand() - 0.5);
    let [hurt, pulls] = [0, 0];
    const go = (a: VaultAct, square: number) => {
      const e = tryVault(v, 'Wren', a, square, () =>
        die(1 + Math.floor(rand() * 20), a === 'pull' ? 5 : 9, key ? 16 : 18)(),
      );
      hurt += e.hurtPct;
      if (a === 'pull') pulls++;
    };
    while (!v.open && pulls < 40) {
      const lines = style === 'reckless' ? [] : style === 'middling' ? v.pulls.slice(-1) : v.pulls;
      const fits = all.filter(
        (c) =>
          c.every((g, d) => (v.locked[d] ? v.dials[d] === g : factOf(v, d, g) !== 'no')) &&
          v.facts.every((f) => f.dial != null || c.includes(f.glyph) === f.holds) &&
          !v.pulls.some((p) => p.dials.every((g, d) => g === c[d])) &&
          lines.every((p) => {
            const s = score(p.dials, c);
            return s.placed === p.placed && s.elsewhere === p.elsewhere;
          }),
      );
      const set = (c: number[]) =>
        c.forEach((g, d) => v.dials[d] === g || go(`set${g}` as SetAct, d + 1));
      set(fits[0]);
      if (style === 'careful' && fits.length > 2) {
        // The dial whose showing glyph splits what is left most evenly.
        const even = (d: number) =>
          Math.abs(fits.filter((c) => c[d] === v.dials[d]).length / fits.length - 0.5);
        const d = [0, 1, 2, 3]
          .filter((i) => !vaultRefusal(v, 'Wren', 'feel', i + 1, HEROES))
          .sort((a, b) => even(a) - even(b))[0];
        if (d != null && even(d) < 0.3) {
          go('feel', d + 1);
          continue;
        }
      }
      go('pull', LEVER);
    }
    return { hurt, pulls, open: v.open ? 1 : 0 };
  };

  test('a careful party opens it, and thinking is much the cheaper way', () => {
    const N = 60;
    for (const act of [2, 3] as const)
      for (const key of [true, false]) {
        const mean = (style: Style) => {
          const runs = Array.from({ length: N }, (_, k) => play(`p${act}-${k}`, act, key, style));
          const avg = (k: keyof (typeof runs)[0]) => runs.reduce((a, r) => a + r[k], 0) / N;
          return { hurt: avg('hurt'), pulls: avg('pulls'), open: avg('open') };
        };
        const [careful, reckless] = [mean('careful'), mean('reckless')];
        if (process.env.VAULT_REPORT)
          console.log(
            act,
            key ? 'key' : 'no key',
            JSON.stringify({ careful, pulls: mean('pulls'), middling: mean('middling'), reckless }),
          );
        expect(careful.open).toBe(1);
        expect(careful.hurt).toBeLessThan(reckless.hurt * 0.65);
      }
  });
});
