/**
 * The Goblin Market (docs/core-gameplay-design.md §21): a shop with a contest beside it. The counter
 * buys and sells at any time, with no rolls. The three stalls each have one fine thing on them, until
 * the last bell or until a rival gets there first. Each hero does one thing at the stalls a bell.
 *
 * What the party owns is how it competes: a keeper takes what they are after at its full worth, and
 * the rival can be held up with something they would rather have.
 *
 * Pure rules. The caller supplies the dice, moves the gold and the goods, and says what is for sale.
 *
 * @module game/rooms/market
 */

import type { InventoryItem } from '../../engine/character';
import { TUNING } from '../config/tuning';
import { gearSlot } from '../loot/equipment';
import { isConsumable, type ShopEntry } from '../loot/generate';
import { MAGIC_ITEMS, itemValue, type MagicItem, type Rarity } from '../loot/magicItems';
import type { Party } from '../party/Party';
import { Seed } from '../rng/seed';
import { kindOf, type WorkKind } from './forge';
import { nearOf, wayBeside } from './paces';
import type { BoardEvent, BoardHero } from './pressureFloor';
import type { CheckResultView } from './skillCheck';

const T = TUNING.MARKET;
const { WIDTH: W, HEIGHT: H, BELLS } = T;
const NEAR = nearOf(W, H);

export type Rolled = 'haggle' | 'steal' | 'delay';
type Counted = 'buy' | 'sell' | 'trade' | 'bait';
export type MarketAct = Rolled | 'take' | `${Counted}:${number}`;
export const MARKET_CHECK: Record<Rolled, { skill: string; tags: string[]; dcDelta?: number }> = {
  haggle: { skill: 'Persuasion', tags: ['social'] },
  steal: { skill: 'Sleight of Hand', tags: ['agility'], dcDelta: T.STEAL_DC },
  delay: { skill: 'Deception', tags: ['social'] },
};
/** "sell:3" as what is done and to which. */
export const partsOf = (act: MarketAct) => {
  const [does, k] = act.split(':');
  return { does: does as Rolled | 'take' | Counted, k: Number(k) };
};

/** Left square of each stall; it takes up two, the keeper's and the one with the goods. */
export const STALLS = [2, 4, 6];
export const SPOTS = { shelf: 0, keeper: W, scales: 2 * W, bell: W - 1 };
export const WATCHMAN = { name: 'Watchman', square: 2 * W + 4 };
export const RIVAL = 'Rival';
export const stallAt = (square: number) =>
  STALLS.findIndex((s) => square === s || square === s + 1);
/** Where the rival stands to buy, and where they are a bell before. */
const frontOf = (stall: number) => STALLS[stall] + 1 + W;
const halfway = (stall: number) => frontOf(stall) + W;

const row = (y: number) => Array.from({ length: W }, (_, x) => y * W + x);
const FURNITURE = new Set([...row(0), SPOTS.keeper, SPOTS.scales, WATCHMAN.square]);
/** The rival's way stays clear, and so do the signs under the goods. */
const KEEP_OFF = new Set([
  ...FURNITURE,
  ...STALLS.flatMap((_, k) => [frontOf(k), halfway(k)]),
  H * W - 1,
]);
const SEATS = [2 * W + 1, 2 * W + 2, 3 * W + 1, 3 * W + 2, 3 * W + 3, W + 1];

/** What sort of thing a keeper or the rival is after. */
export type Wanted = WorkKind | 'potion';
const WANTED: Wanted[] = ['weapon', 'armor', 'trinket', 'potion'];

export interface Ware {
  item: MagicItem;
  kind: WorkKind;
  price: number;
  /** What its keeper takes at full worth. */
  wants: Wanted;
  haggled?: boolean;
  gone?: 'party' | 'rival';
}

/** Something the party could part with. */
export interface Good {
  who: string;
  name: string;
  /** Null for plain gear, which only the counter will take. */
  kind: Wanted | null;
  worth: number;
  worn: boolean;
}

export interface Market {
  wares: Ware[];
  /** Bells still to ring. */
  bells: number;
  /** The stall the watchman looks at, bell by bell. */
  watch: number[];
  /** Gold the shopkeeper has left to buy with. */
  purse: number;
  rival: {
    square: number;
    /** The stall they are making for; null once they have gone home. */
    target: number | null;
    /** Bells until they are there. */
    legs: number;
    /** Stalls in the order they fancy them. */
    order: number[];
    wants: Wanted;
    purse: number;
    held: boolean;
  };
  /** Who has done something at the stalls this bell. */
  acted: string[];
  /** A theft has been tried: there is no second. */
  stole: boolean;
  /** Somebody was caught at it, and the stalls will not serve them. */
  shut: boolean;
  at: Record<string, number>;
  last?: MarketEvent;
}
export interface MarketEvent extends BoardEvent<MarketAct> {
  /** What changed hands: gold to the party (or from it), and things each way. */
  deal?: { gold: number; gets?: MagicItem; gives?: Good };
  /** Caught stealing. */
  caught?: boolean;
}

/** What the caller keeps up to date round it. */
export interface Trade {
  stock: ShopEntry[];
  goods: Good[];
  gold: number;
}
export interface MarketHero extends BoardHero<MarketAct> {
  busy: boolean;
}
export interface MarketView extends Market, Trade {
  width: number;
  height: number;
  heroes: MarketHero[];
  reach: number[];
  danger: number;
}

/* -- what things are worth -- */

const PLUS: Record<string, Rarity> = { 1: 'uncommon', 2: 'rare', 3: 'very-rare' };
/** What a carried thing is worth, and to whom; null when nobody would have it. */
export function appraise(item: InventoryItem): { kind: Wanted | null; worth: number } | null {
  const known = MAGIC_ITEMS.find((m) => m.name === item.name);
  if (known?.utility) return null;
  // The forge makes "+2 Shield", which the catalogue does not have.
  const rarity = known?.rarity ?? PLUS[/^\+([123]) /.exec(item.name)?.[1] ?? ''];
  if (!rarity) return gearSlot(item) ? { kind: null, worth: T.PLAIN } : null;
  const forged = item.forged ?? [];
  const master = forged.filter((f) => f.startsWith('Masterwork')).length;
  const worth =
    itemValue({ rarity } as MagicItem) *
    T.MASTERWORK ** Math.min(1, master) *
    T.FLAW ** (forged.length - master);
  return {
    kind: known && isConsumable(known) ? 'potion' : kindOf(item.slot),
    worth: Math.round(worth),
  };
}

/** Everything the party could sell. Plain gear in use is left out: it is worth more on. */
export function goodsOf(party: Party): Good[] {
  const seen = new Set<string>();
  return party.members.flatMap((m) =>
    m.inventory.flatMap((item): Good[] => {
      const worn = !!item.equipped;
      const key = `${m.name}|${item.name}|${worn}|${item.forged ?? ''}`;
      const value = appraise(item);
      if (!value || seen.has(key) || (worn && !value.kind)) return [];
      seen.add(key);
      return [{ who: m.name, name: item.name, worn, ...value }];
    }),
  );
}

export const sellsFor = (m: Pick<Market, 'purse'>, good: Good) =>
  Math.min(m.purse, Math.floor(good.worth * T.SELL));
export const baitsFor = (m: Pick<Market, 'rival'>, good: Good) =>
  Math.min(m.rival.purse, Math.floor(good.worth * T.BAIT));
/** Gold still to find once a thing is traded in. No change is given. */
export const owes = (ware: Ware, good: Good) => Math.max(0, ware.price - good.worth);

/* -- how it stands -- */

export function buildMarket(
  seed: string,
  heroes: string[],
  wares: ShopEntry[],
  level: number,
): Market {
  const rng = new Seed(`${seed}:market`);
  const kinds = wares.map((w) => kindOf(w.item.slot));
  let wants = rng.shuffle([...WANTED]);
  // Nobody wants more of what they already sell. Three stalls and four sorts, so there is a way.
  while (kinds.some((k, i) => k === wants[i])) wants = rng.shuffle(wants);
  const watch: number[] = [];
  while (watch.length < BELLS) {
    const next = rng.nextInt(0, STALLS.length - 1);
    if (next !== watch[watch.length - 1]) watch.push(next);
  }
  const purse = T.PURSE + T.PURSE_PER_LEVEL * level;
  const order = rng.shuffle(wares.map((_, k) => k));
  return {
    wares: wares.map(({ item, price }, k) => ({ item, price, kind: kinds[k], wants: wants[k] })),
    bells: BELLS,
    watch,
    purse,
    rival: {
      square: H * W - 1,
      target: order[0] ?? null,
      legs: T.LEGS,
      order,
      wants: rng.choice(WANTED),
      purse,
      held: false,
    },
    acted: [],
    stole: false,
    shut: false,
    at: Object.fromEntries(heroes.map((n, k) => [n, SEATS[k % SEATS.length]])),
  };
}

type Open = Pick<Market, 'bells' | 'shut'>;
export const isOpen = (m: Open) => m.bells > 0 && !m.shut;
/** The stall under the watchman's lantern, now or some bells on. */
export const watched = (m: Pick<Market, 'watch' | 'bells'>, later = 0): number | undefined =>
  m.watch[BELLS - m.bells + later];
/** The squares that lantern falls on. */
export const litBy = (m: Pick<Market, 'watch' | 'bells' | 'shut'>): number[] => {
  const k = watched(m);
  if (!isOpen(m) || k == null) return [];
  return [0, 1, W, W + 1].map((d) => STALLS[k] + d);
};
const path = (from: number, to: number) =>
  from === to ? [from] : [...wayBeside(NEAR, FURNITURE, { [RIVAL]: from }, RIVAL, [to]), to];
/** The way the rival means to go. */
export function trailOf(m: Pick<Market, 'rival' | 'bells' | 'shut'>): number[] {
  const { square, target, legs } = m.rival;
  if (!isOpen(m) || target == null) return [];
  if (legs < T.LEGS) return path(square, frontOf(target));
  return [...path(square, halfway(target)), frontOf(target)];
}

export const marketReach = (m: Market): number[] => [
  SPOTS.shelf,
  SPOTS.scales,
  ...(isOpen(m)
    ? [
        ...STALLS.flatMap((s, k) => (m.wares[k] && !m.wares[k].gone ? [s, s + 1] : [])),
        ...(m.rival.target == null ? [] : [m.rival.square]),
      ]
    : []),
];

export const marketActs = ({ stock, goods }: Trade): MarketAct[] => [
  'take',
  'haggle',
  'steal',
  'delay',
  ...stock.map((_, k): MarketAct => `buy:${k}`),
  ...goods.flatMap((_, k): MarketAct[] => [`sell:${k}`, `trade:${k}`, `bait:${k}`]),
];

/** Why this cannot be done there, or null when it can. */
export function marketRefusal(
  m: Market & Trade,
  who: string,
  act: MarketAct,
  square: number,
): string | null {
  const { does, k } = partsOf(act);
  if (does === 'buy') {
    if (square !== SPOTS.shelf || !m.stock[k]) return 'That is not on the shelf.';
    return m.stock[k].price > m.gold ? 'Not enough gold.' : null;
  }
  const good = m.goods[k];
  if (does === 'sell') {
    if (square !== SPOTS.scales || !good) return 'There is no such thing to sell.';
    return m.purse > 0 ? null : 'The shopkeeper has no coin left.';
  }
  if (!isOpen(m)) return 'The stalls are shut.';
  if (does === 'delay' || does === 'bait') {
    if (m.rival.target == null || square !== m.rival.square) return 'The rival is not there.';
    if (does === 'bait' && !good) return 'There is no such thing to offer.';
    if (does === 'bait' && good.kind !== m.rival.wants) return 'They have no use for that.';
    if (m.acted.includes(who)) return `${who} has had their turn this bell.`;
    return m.rival.held ? 'They are held up already.' : null;
  }
  const stall = stallAt(square);
  const ware = m.wares[stall];
  if (!ware || ware.gone) return 'There is nothing on that stall.';
  if (does === 'trade' && !good) return 'There is no such thing to trade.';
  if (does === 'trade' && good.kind !== ware.wants) return 'The keeper has no use for that.';
  if (m.acted.includes(who)) return `${who} has had their turn this bell.`;
  if (does === 'take') return ware.price > m.gold ? 'Not enough gold.' : null;
  if (does === 'trade') return owes(ware, good) > m.gold ? 'Not enough gold for the rest.' : null;
  if (does === 'haggle') return ware.haggled ? 'They have named their last price for this.' : null;
  if (m.stole) return 'Everyone is watching their goods now.';
  return watched(m) === stall ? 'The watchman is looking right at it.' : null;
}

/** Point the rival at the next thing they fancy. */
function retarget(m: Market): void {
  m.rival.target = m.rival.order.find((k) => !m.wares[k].gone) ?? null;
  m.rival.legs = T.LEGS;
}

const gp = (n: number) => `${n} gp`;
const FAILED: Record<Rolled, (who: string, ware?: Ware) => string> = {
  haggle: (who, w) => `${who} gives offence. The ${w!.item.name} is now ${gp(w!.price)}.`,
  steal: (who) => `${who} is caught with a hand on it. Every stall slams shut.`,
  delay: (who) => `${who} is brushed aside.`,
};

/** Do it, changing `m`. The gold and the goods in the event's `deal` are for the caller to move. */
export function tryMarket(
  m: Market,
  { stock, goods }: Trade,
  who: string,
  act: MarketAct,
  square: number,
  check: () => CheckResultView,
): MarketEvent {
  const { does, k } = partsOf(act);
  const event: MarketEvent = {
    n: (m.last?.n ?? 0) + 1,
    who,
    act,
    square,
    path: [m.at[who]],
    hurtPct: 0,
    damage: 0,
    crossed: false,
    text: '',
  };
  m.last = event;
  if (does === 'buy') {
    const { item, price } = stock[k];
    event.deal = { gold: -price, gets: item };
    event.text = `Bought ${item.name} for ${gp(price)}.`;
    return event;
  }
  const good = goods[k];
  if (does === 'sell') {
    const gold = sellsFor(m, good);
    m.purse -= gold;
    event.deal = { gold, gives: good };
    event.text = `Sold ${good.name} for ${gp(gold)}.`;
    return event;
  }

  // At the stalls: they walk over, and that is their turn this bell.
  const stall = stallAt(square);
  const ware: Ware | undefined = m.wares[stall];
  const beside = ware ? [STALLS[stall], STALLS[stall] + 1] : [square];
  event.path = wayBeside(NEAR, KEEP_OFF, m.at, who, beside);
  m.at[who] = event.path[event.path.length - 1];
  m.acted.push(who);
  const carryOff = () => {
    ware.gone = 'party';
    if (m.rival.target === stall) retarget(m);
  };
  if (does === 'take') {
    event.deal = { gold: -ware.price, gets: ware.item };
    event.text = `Bought ${ware.item.name} for ${gp(ware.price)}.`;
    carryOff();
    return event;
  }
  if (does === 'trade') {
    const rest = owes(ware, good);
    event.deal = { gold: -rest, gets: ware.item, gives: good };
    event.text = `Traded ${good.name}${rest ? ` and ${gp(rest)}` : ''} for ${ware.item.name}.`;
    carryOff();
    return event;
  }
  if (does === 'bait') {
    const gold = baitsFor(m, good);
    m.rival.purse -= gold;
    m.rival.held = true;
    event.deal = { gold, gives: good };
    event.text = `The rival cannot resist: ${gp(gold)} for ${good.name}, and they lose a bell over it.`;
    return event;
  }

  const roll = check();
  const natural = roll.roll.chosen;
  const success = natural === 20 || (roll.success && natural !== 1);
  event.roll = {
    skill: MARKET_CHECK[does].skill,
    natural,
    total: roll.roll.total,
    dc: roll.dc,
    success,
  };
  if (does === 'haggle') {
    ware.haggled = true;
    ware.price = Math.max(
      1,
      Math.round(ware.price * (1 + (success ? -T.HAGGLE_OFF : T.HAGGLE_UP))),
    );
    event.text = `${who} talks the ${ware.item.name} down to ${gp(ware.price)}.`;
  } else if (does === 'delay') {
    m.rival.held = success;
    event.text = `${who} keeps the rival talking. They lose a bell.`;
  } else {
    m.stole = true;
    if (success) {
      event.deal = { gold: 0, gets: ware.item };
      event.text = `${who} walks off with ${ware.item.name}, and nobody sees.`;
      carryOff();
    } else {
      m.shut = true;
      event.caught = true;
    }
  }
  if (!success) event.text = FAILED[does](who, ware);
  return event;
}

/** Ring the next bell, changing `m`: the rival walks on, and everyone has a turn again. */
export function passBell(m: Market): string {
  const { rival } = m;
  const from = rival.square;
  const said: string[] = [];
  let walked = [from];
  if (rival.target != null) {
    const ware = m.wares[rival.target];
    if (rival.held) said.push('The rival is still held up.');
    else {
      rival.legs--;
      const to = rival.legs ? halfway(rival.target) : frontOf(rival.target);
      walked = path(from, to);
      rival.square = to;
      if (rival.legs) said.push(`The rival comes on towards the ${ware.item.name}.`);
      else {
        ware.gone = 'rival';
        said.push(`The rival buys the ${ware.item.name}.`);
        retarget(m);
      }
    }
  }
  rival.held = false;
  m.acted = [];
  m.bells--;
  if (!m.bells) said.push('The last bell: the stalls pack up. The counter stays open.');
  else if (!said.length) said.push('The bell rings.');
  const who = Object.keys(m.at)[0];
  const text = said.join(' ');
  m.last = {
    n: (m.last?.n ?? 0) + 1,
    who,
    act: 'take',
    square: SPOTS.bell,
    path: [m.at[who]],
    hurtPct: 0,
    damage: 0,
    crossed: false,
    text,
    others: [{ id: RIVAL, path: walked }],
  };
  return text;
}

export function marketView(m: Market, trade: Trade, heroes: BoardHero<MarketAct>[]): MarketView {
  return {
    ...structuredClone(m),
    stock: trade.stock,
    goods: trade.goods,
    gold: trade.gold,
    width: W,
    height: H,
    heroes: heroes.map((h) => ({ ...h, busy: isOpen(m) && m.acted.includes(h.name) })),
    reach: marketReach(m),
    danger: 0,
  };
}
