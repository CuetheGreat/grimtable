import { describe, expect, test } from 'vitest';
import { TUNING } from '../../src/game/config/tuning';
import type { MagicItem } from '../../src/game/loot/magicItems';
import {
  SPOTS,
  STALLS,
  appraise,
  buildMarket,
  isOpen,
  litBy,
  marketReach,
  marketRefusal,
  passBell,
  trailOf,
  tryMarket,
  watched,
  type Good,
  type MarketAct,
  type Trade,
} from '../../src/game/rooms/market';
import type { CheckResultView } from '../../src/game/rooms/skillCheck';

const HEROES = ['Bram', 'Sable', 'Orin', 'Wren'];
const item = (name: string, slot: MagicItem['slot']): MagicItem => ({
  name,
  slot,
  rarity: 'uncommon',
  note: '',
});
const WARES = [
  { item: item('Sword', 'weapon'), price: 320 },
  { item: item('Mail', 'armor'), price: 300 },
  { item: item('Ring', 'ring'), price: 280 },
];
const good = (kind: Good['kind'], worth = 300): Good => ({
  who: 'Bram',
  name: 'Old thing',
  kind,
  worth,
  worn: false,
});
const open = (seed = 'market') => buildMarket(seed, HEROES, WARES, 3);
type M = ReturnType<typeof open>;
const trade = (over: Partial<Trade> = {}): Trade => ({ stock: [], goods: [], gold: 1000, ...over });
const go = (m: M, who: string, act: MarketAct, square: number, t = trade(), success = true) =>
  tryMarket(
    m,
    t,
    who,
    act,
    square,
    () => ({ dc: 12, success, roll: { chosen: 10, total: 10 } }) as unknown as CheckResultView,
  );
const no = (m: M, who: string, act: MarketAct, square: number, t = trade()) =>
  marketRefusal({ ...m, ...t }, who, act, square);
/** A stall the watchman is not looking at. */
const dark = (m: M) => [0, 1, 2].find((k) => k !== watched(m))!;

describe('The Goblin Market — rules', () => {
  test('no keeper wants what they sell, and no two want the same', () => {
    for (let k = 0; k < 50; k++) {
      const { wares } = open(`wants-${k}`);
      expect(new Set(wares.map((w) => w.wants)).size).toBe(3);
      expect(wares.every((w) => w.wants !== w.kind)).toBe(true);
    }
  });

  test('left alone, the rival gets two of the three and the stalls shut; the counter does not', () => {
    const m = open();
    const [first, second] = m.rival.order;
    passBell(m);
    expect(m.wares.every((w) => !w.gone)).toBe(true);
    passBell(m);
    expect(m.wares[first].gone).toBe('rival');
    passBell(m);
    passBell(m);
    expect(m.wares[second].gone).toBe('rival');
    expect(isOpen(m)).toBe(false);
    expect(marketReach(m)).toEqual([SPOTS.shelf, SPOTS.scales]);
    expect(no(m, 'Bram', 'sell:0', SPOTS.scales, trade({ goods: [good(null)] }))).toBeNull();
  });

  test('the rival loses a bell when held up, and turns to something else when beaten to it', () => {
    const m = open();
    const target = m.rival.target!;
    expect(go(m, 'Bram', 'delay', m.rival.square).roll!.success).toBe(true);
    expect(no(m, 'Sable', 'delay', m.rival.square)).toMatch(/already/);
    passBell(m);
    expect(m.rival.legs).toBe(TUNING.MARKET.LEGS);
    passBell(m);
    expect(m.rival.legs).toBe(1);
    go(m, 'Bram', 'take', STALLS[target]);
    expect(m.rival.target).not.toBe(target);
    expect(m.rival.legs).toBe(TUNING.MARKET.LEGS);
  });

  test('one turn a bell at the stalls, and as many as they like at the counter', () => {
    const m = open();
    const t = trade({ goods: [good('weapon')], stock: [WARES[0]] });
    go(m, 'Bram', 'haggle', STALLS[0]);
    expect(no(m, 'Bram', 'take', STALLS[1])).toMatch(/turn/);
    expect(no(m, 'Bram', 'sell:0', SPOTS.scales, t)).toBeNull();
    expect(no(m, 'Bram', 'buy:0', SPOTS.shelf, t)).toBeNull();
    passBell(m);
    expect(no(m, 'Bram', 'take', STALLS[1])).toBeNull();
  });

  test('haggling moves the price once, either way', () => {
    const m = open();
    go(m, 'Bram', 'haggle', STALLS[0]);
    go(m, 'Sable', 'haggle', STALLS[1], trade(), false);
    expect(m.wares.map((w) => w.price)).toEqual([240, 345, 280]);
    expect(no(m, 'Orin', 'haggle', STALLS[0])).toMatch(/last price/);
  });

  test('a keeper takes what they want at full worth, gives no change, and takes nothing else', () => {
    const m = open();
    const { wants } = m.wares[0];
    const other = wants === 'weapon' ? 'armor' : 'weapon';
    expect(no(m, 'Bram', 'trade:0', STALLS[0], trade({ goods: [good(other)] }))).toMatch(/no use/);
    const poor = trade({ goods: [good(wants)], gold: 10 });
    expect(no(m, 'Bram', 'trade:0', STALLS[0], poor)).toMatch(/gold/);
    expect(go(m, 'Bram', 'trade:0', STALLS[0], trade({ goods: [good(wants)] })).deal!.gold).toBe(
      -20,
    );
    const rich = trade({ goods: [good(m.wares[1].wants, 3000)] });
    expect(go(m, 'Sable', 'trade:0', STALLS[1], rich).deal!.gold).toBe(-0);
  });

  test('the counter pays half until its purse is empty, and the rival pays more for what they like', () => {
    const m = open();
    const t = trade({ goods: [good('weapon', 300), good('weapon', 3000), good(m.rival.wants)] });
    const { purse } = m;
    expect(go(m, 'Bram', 'sell:0', SPOTS.scales, t).deal!.gold).toBe(150);
    expect(go(m, 'Bram', 'sell:1', SPOTS.scales, t).deal!.gold).toBe(purse - 150);
    expect(no(m, 'Bram', 'sell:1', SPOTS.scales, t)).toMatch(/no coin/);
    expect(go(m, 'Bram', 'bait:2', m.rival.square, t).deal!.gold).toBe(225);
    expect(m.rival.held).toBe(true);
  });

  test('nobody steals under the lantern, and nobody tries twice', () => {
    const m = open();
    expect(no(m, 'Sable', 'steal', STALLS[watched(m)!])).toMatch(/watchman/);
    expect(litBy(m)).toContain(STALLS[watched(m)!]);
    const k = dark(m);
    expect(go(m, 'Sable', 'steal', STALLS[k]).deal).toEqual({ gold: 0, gets: m.wares[k].item });
    expect(
      no(m, 'Orin', 'steal', STALLS[[0, 1, 2].find((x) => x !== k && x !== watched(m))!]),
    ).toMatch(/watching/);
    expect(isOpen(m)).toBe(true);
  });

  test('a thief who is caught gets nothing, and shuts the stalls', () => {
    const m = open();
    const e = go(m, 'Sable', 'steal', STALLS[dark(m)], trade(), false);
    expect([e.caught, e.deal, isOpen(m)]).toEqual([true, undefined, false]);
  });

  test("nobody stands in the rival's way, on a sign or on somebody else", () => {
    for (let k = 0; k < 30; k++) {
      const m = open(`way-${k}`);
      for (let bell = 0; bell < 3; bell++) {
        HEROES.forEach((h, n) => {
          const stall = (n + k) % 3;
          if (!no(m, h, 'haggle', STALLS[stall])) go(m, h, 'haggle', STALLS[stall]);
        });
        const at = Object.values(m.at);
        expect(new Set(at).size).toBe(4);
        expect(at).not.toContain(m.rival.square);
        expect(trailOf(m)[0]).toBe(m.rival.square);
        passBell(m);
        expect(Object.values(m.at)).not.toContain(m.rival.square);
      }
    }
  });

  test('a masterwork is worth more, a flaw takes something off, and keys are not for sale', () => {
    const base = { name: '+1 Weapon', slot: 'weapon' as const, equipped: true };
    expect(appraise(base)).toEqual({ kind: 'weapon', worth: 300 });
    expect(appraise({ ...base, forged: ['Masterwork (+1 damage)'] })!.worth).toBe(375);
    expect(appraise({ ...base, forged: ['Heavy (+2 damage, −1 to hit)'] })!.worth).toBe(255);
    expect(appraise({ name: '+2 Shield', slot: 'shield', equipped: true })!.worth).toBe(3000);
    expect(appraise({ name: 'Greatsword', equipped: false })).toEqual({ kind: null, worth: 10 });
    expect(appraise({ name: "Dungeoneer's Pack", equipped: false })).toBeNull();
  });
});
