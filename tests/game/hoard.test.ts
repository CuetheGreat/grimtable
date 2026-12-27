import { describe, expect, test } from 'vitest';
import { TUNING } from '../../src/game/config/tuning';
import {
  buildHoard,
  denSquares,
  drawOdds,
  handsFull,
  hoardReach,
  hoardRefusal,
  hoardView,
  isAwake,
  tookPrize,
  tryHoard,
  type Hoard,
  type HoardAct,
  type LootKind,
} from '../../src/game/rooms/hoard';
import type { CheckResultView } from '../../src/game/rooms/skillCheck';

const HEROES = ['Bram', 'Sable', 'Wren', 'Piety'];
const KINDS: LootKind[] = ['prize', 'coins', 'coins', 'vial', 'chest', 'chest', 'embers'];
const LOOK = { name: 'Ogre', type: 'giant', size: 'Large', flies: false, actions: [] };
const build = (seed: string, act = 1): Hoard =>
  buildHoard(seed, act, HEROES, { slug: 'ogre', name: 'Ogre', look: LOOK, size: 2 }, 5, [
    ...KINDS.map((kind) => ({ kind, prize: { gold: 10 } })),
    { kind: 'chest', prize: null },
  ]);
const roll = (natural: number, success: boolean) => () =>
  ({ dc: 12, success, roll: { chosen: natural, total: natural } }) as unknown as CheckResultView;
const of = (h: Hoard, kind: LootKind) => h.loot.find((l) => l.kind === kind && !l.gone)!;
const teeth = (h: Hoard) => h.loot.find((l) => !l.prize)!;
const go = (h: Hoard, act: HoardAct, square: number, natural = 12, who = 'Sable') => {
  expect(hoardRefusal(h, who, act, square, HEROES)).toBeNull();
  return tryHoard(h, who, act, square, roll(natural, natural > 10));
};

describe('The Stolen Cup', () => {
  test('every layout has a spot for everything, clear of the sleeper and the heroes', () => {
    for (let s = 0; s < 300; s++) {
      const h = build(`lay-${s}`, (s % 3) + 1);
      const all = [...h.loot.map((l) => l.square), ...denSquares(h.den), ...Object.values(h.at)];
      expect(new Set(all).size).toBe(all.length);
      for (const l of h.loot) {
        const e = tryHoard(structuredClone(h), 'Bram', 'take', l.square, roll(12, true));
        const end = e.path[e.path.length - 1];
        const { WIDTH: W } = TUNING.HOARD;
        expect(Math.abs((end % W) - (l.square % W))).toBeLessThanOrEqual(1);
        expect(Math.abs(Math.floor(end / W) - Math.floor(l.square / W))).toBeLessThanOrEqual(1);
      }
    }
  });

  test('the first piece owes no draw, and the rest wake it on the second dark stone', () => {
    let woke = 0;
    for (let s = 0; s < 200; s++) {
      const h = build(`draw-${s}`);
      expect(go(h, 'take', of(h, 'prize').square).drew).toBeUndefined();
      expect(h.noise).toBe(TUNING.HOARD.NOISE.prize);
      const thieves = ['Sable', 'Bram', 'Bram', 'Wren', 'Wren', 'Piety'];
      let dark = 0;
      for (const who of thieves) {
        const l = h.loot.find((x) => !x.gone && x.prize)!;
        const e = go(h, 'take', l.square, 12, who);
        dark += +(e.drew === 'dark');
        expect(e.crossed).toBe(dark === TUNING.HOARD.WAKES);
        if (e.crossed) break;
      }
      woke += +isAwake(h);
      if (isAwake(h)) expect(hoardRefusal(h, 'Piety', 'take', of(h, 'chest')?.square ?? 0, HEROES)).toBe('it is awake');
    }
    // Taking the lot is a bad bet, but a bet.
    expect(woke).toBeGreaterThan(80);
    expect(woke).toBeLessThan(190);
  });

  test('a slip doubles the noise, and a natural 20 makes none', () => {
    const h = build('noise');
    go(h, 'take', of(h, 'coins').square, 5);
    expect(h.noise).toBe(2 * TUNING.HOARD.NOISE.coins);
    go(h, 'take', of(h, 'coins').square, 20);
    expect(h.noise).toBe(2 * TUNING.HOARD.NOISE.coins);
    expect(drawOdds(10)).toBe(50);
  });

  test('two pieces fill a hero’s hands', () => {
    const h = build('hands');
    go(h, 'take', of(h, 'vial').square);
    expect(handsFull(h, 'Sable')).toBe(false);
    go(h, 'take', of(h, 'coins').square);
    expect(handsFull(h, 'Sable')).toBe(true);
  });

  test('the chest with teeth gives nothing, is loud, and is not told until found', () => {
    const h = build('bite');
    const { square } = teeth(h);
    const shut = hoardView(h, []).loot.filter((l) => l.kind === 'chest');
    expect(new Set(shut.map((l) => JSON.stringify({ ...l, square: 0 }))).size).toBe(1);
    const e = go(h, 'take', square, 3);
    expect(e.hurtPct).toBeGreaterThan(0);
    expect(h.noise).toBe(TUNING.HOARD.BITE);
    expect(h.carried.Sable).toBe(0);
    expect(hoardReach(h)).not.toContain(square);
    const other = build('bite');
    go(other, 'study', square);
    expect(hoardView(other, []).loot.find((l) => l.square === square)!.bites).toBe(true);
    expect(other.tries).toBe(0);
  });

  test('a look is had once, and a tune is hummed once', () => {
    const h = build('once');
    const chest = of(h, 'chest').square;
    go(h, 'study', chest, 4);
    expect(h.noise).toBe(TUNING.HOARD.SLIP);
    expect(hoardRefusal(h, 'Bram', 'study', chest, HEROES)).toBe('it has been looked over');
    go(h, 'hush', h.den);
    expect(h.noise).toBe(0);
    expect(hoardRefusal(h, 'Bram', 'hush', h.den, HEROES)).toBe('that has been tried');
    expect(tookPrize(h)).toBe(false);
  });
});
