/**
 * The Stolen Cup (docs/core-gameplay-design.md §19): treasure laid round something asleep. Every
 * piece lifted puts its noise in a bag everyone can see, and one stone is drawn: a dark one and the
 * sleeper stirs, a second and it wakes, and then it is a fight. The first piece is free of the draw.
 * What has been taken is kept whatever happens, so the only question is ever whether to take one more.
 * One of the chests bites, and the finest piece of all is one the sleeper will come looking for.
 *
 * Pure rules. The caller supplies the dice, takes the hit points and hands out what was lifted.
 * `hoardView` never says which chest bites, or what is in one, until somebody has found out.
 *
 * @module game/rooms/hoard
 */

import { TUNING } from '../config/tuning';
import type { MagicItem } from '../loot/magicItems';
import { Seed } from '../rng/seed';
import type { CreatureLook } from '../state/GameStateManager';
import { spikePct, type BoardEvent, type BoardHero } from './pressureFloor';
import type { CheckResultView } from './skillCheck';

export type HoardAct = 'take' | 'study' | 'hush';

export const HOARD_CHECK: Record<HoardAct, { skill: string; tags: string[] }> = {
  take: { skill: 'Sleight of Hand', tags: ['agility'] },
  study: { skill: 'Investigation', tags: ['lore', 'perception'] },
  hush: { skill: 'Performance', tags: ['social'] },
};

export type HoardEvent = BoardEvent<HoardAct> & {
  /** The stone drawn from the bag, when one was. */
  drew?: 'dark' | 'pale';
};

export type LootKind = 'coins' | 'vial' | 'chest' | 'embers' | 'prize';
/** What a piece is worth. A chest with nothing in it is the one with teeth. */
export interface Prize {
  gold?: number;
  item?: MagicItem;
  embers?: number;
}
export interface Loot {
  kind: LootKind;
  square: number;
  /** Dark stones it puts in the bag. */
  noise: number;
  prize: Prize | null;
  /** Everyone can see what it is. */
  known: boolean;
  /** Somebody has had their one look. */
  studied: boolean;
  gone: boolean;
}

export interface Sleeper {
  slug: string;
  name: string;
  look: CreatureLook;
  /** Squares across, as drawn: never more than the space left for it. */
  size: number;
}

export interface Hoard {
  seed: string;
  sleeper: Sleeper;
  /** Top left of the two-by-two it lies in. */
  den: number;
  loot: Loot[];
  /** Dark stones in the bag, among `CALM` pale ones. */
  noise: number;
  stirs: number;
  /** Pieces tried for so far: the first owes no draw. */
  tries: number;
  hushed: boolean;
  /** Floor it would hunt them down on, if they make off with its prize. */
  due: number;
  at: Record<string, number>;
  carried: Record<string, number>;
  danger: number;
  last?: HoardEvent;
}

export interface LootView {
  kind: LootKind;
  square: number;
  noise: number;
  studied: boolean;
  /** Found out to be the one with teeth. */
  bites: boolean;
  /** What is in it, once that is known. */
  what?: string;
  note?: string;
}
export interface HoardHero extends BoardHero<HoardAct> {
  carried: number;
}
export interface HoardView {
  width: number;
  height: number;
  sleeper: Sleeper;
  den: number;
  loot: LootView[];
  noise: number;
  calm: number;
  stirs: number;
  awake: boolean;
  /** The next piece owes no draw. */
  free: boolean;
  hushed: boolean;
  due: number;
  heroes: HoardHero[];
  reach: number[];
  danger: number;
  last?: Hoard['last'];
}

const { WIDTH: W, HEIGHT: H, CALM, WAKES, HANDS, HUSH, SLIP, BITE, NOISE } = TUNING.HOARD;
/** Squares along the near edge where the bag's stones are laid out. */
export const TRAY = 3;

const squares = Array.from({ length: W * H }, (_, i) => i);
const NEAR = squares.map((i) =>
  squares.filter(
    (n) =>
      n !== i &&
      Math.abs((n % W) - (i % W)) <= 1 &&
      Math.abs(Math.floor(n / W) - Math.floor(i / W)) <= 1,
  ),
);
export const denSquares = (den: number) => [den, den + 1, den + W, den + W + 1];
const isTray = (i: number) => i >= (H - 1) * W && i % W < TRAY;

export const isAwake = (h: Pick<Hoard, 'stirs'>) => h.stirs >= WAKES;
/** Chance in percent that a stone drawn from a bag with this much noise in it is dark. */
export const drawOdds = (noise: number) => Math.round((100 * noise) / (noise + CALM));
const lootAt = (h: Hoard, square: number) => h.loot.find((l) => l.square === square && !l.gone);
/** What stands in the way. */
const blocked = (h: Pick<Hoard, 'den' | 'loot'>) =>
  new Set([...denSquares(h.den), ...h.loot.filter((l) => !l.gone).map((l) => l.square)]);

/** The shortest way for `who` to stand beside any of `goals`, start included. */
function wayBeside(h: Hoard, who: string, goals: number[]): number[] {
  const walls = blocked(h);
  const taken = new Set(Object.entries(h.at).flatMap(([n, i]) => (n === who ? [] : [i])));
  const from = h.at[who];
  const came = new Map<number, number | null>([[from, null]]);
  for (const i of came.keys()) {
    if (!taken.has(i) && NEAR[i].some((n) => goals.includes(n))) {
      const path = [i];
      for (let p = came.get(i); p != null; p = came.get(p)) path.unshift(p);
      return path;
    }
    for (const n of NEAR[i]) if (!came.has(n) && !walls.has(n)) came.set(n, i);
  }
  return [from]; // crowded out: they lean over from where they are
}

export function buildHoard(
  seed: string,
  act: number,
  heroes: string[],
  sleeper: Sleeper,
  due: number,
  prizes: Array<{ kind: LootKind; prize: Prize | null }>,
): Hoard {
  const rng = new Seed(seed);
  for (;;) {
    const den = rng.nextInt(1, H - 3) * W + rng.nextInt(4, W - 3);
    const bed = denSquares(den);
    const spots = rng.shuffle(squares.filter((i) => i % W > 1 && !bed.includes(i) && !isTray(i)));
    // The prize lies against its flank; the rest is spread out so there is always room to stand.
    const chosen: number[] = [spots.find((i) => i % W > (den % W) && NEAR[i].some((n) => bed.includes(n)))!];
    for (const i of spots)
      if (chosen.length < prizes.length && !chosen.some((c) => c === i || NEAR[c].includes(i)))
        chosen.push(i);
    // Everything needs a few places to stand beside it that can be walked to.
    const open = new Set([0]);
    for (const i of open)
      for (const n of NEAR[i]) if (!bed.includes(n) && !chosen.includes(n)) open.add(n);
    if (
      chosen.length < prizes.length ||
      chosen.some((c) => NEAR[c].filter((n) => open.has(n)).length < 3)
    )
      continue;
    const loot = [...prizes]
      .sort((a, b) => +(b.kind === 'prize') - +(a.kind === 'prize'))
      .map(({ kind, prize }, k): Loot => ({
        kind,
        prize,
        square: chosen[k],
        noise: NOISE[kind],
        known: kind !== 'chest',
        studied: false,
        gone: false,
      }));
    return {
      seed,
      sleeper,
      den,
      loot,
      noise: 0,
      stirs: 0,
      tries: 0,
      hushed: false,
      due,
      at: Object.fromEntries(heroes.map((n, k) => [n, (k % (H - 1)) * W + Math.floor(k / (H - 1))])),
      carried: Object.fromEntries(heroes.map((n) => [n, 0])),
      danger: act - 1,
    };
  }
}

export const handsFull = (h: Hoard, who: string) => h.carried[who] >= HANDS;
/** They have the piece it will come looking for. */
export const tookPrize = (h: Hoard) => h.loot.some((l) => l.kind === 'prize' && l.gone);

export const hoardReach = (h: Hoard) => [
  ...h.loot.filter((l) => !l.gone && !(l.known && !l.prize)).map((l) => l.square),
  ...(h.hushed ? [] : denSquares(h.den)),
];

/** Why `who` may not do this, or null when they may. */
export function hoardRefusal(
  h: Hoard,
  who: string,
  act: HoardAct,
  square: number,
  free: string[],
): string | null {
  if (!free.includes(who)) return `${who} cannot act`;
  if (isAwake(h)) return 'it is awake';
  if (act === 'hush') {
    if (!denSquares(h.den).includes(square)) return 'there is nothing asleep there';
    if (h.hushed) return 'that has been tried';
    return h.noise ? null : 'it is sleeping soundly already';
  }
  const l = lootAt(h, square);
  if (!l) return 'there is nothing to take there';
  if (act === 'study')
    return l.known ? 'you already know what it is' : l.studied ? 'it has been looked over' : null;
  return l.known && !l.prize ? 'that is the one with teeth' : null;
}

/** Do it, changing `h`. `check` rolls a skill for `who`. */
export function tryHoard(
  h: Hoard,
  who: string,
  act: HoardAct,
  square: number,
  check: () => CheckResultView,
): HoardEvent {
  const path = wayBeside(h, who, act === 'hush' ? denSquares(h.den) : [square]);
  h.at[who] = path[path.length - 1];
  const roll = check();
  const natural = roll.roll.chosen;
  const success = natural === 20 || (roll.success && natural !== 1);
  const event: HoardEvent = {
    n: (h.last?.n ?? 0) + 1,
    who,
    act,
    square,
    path,
    roll: {
      skill: HOARD_CHECK[act].skill,
      natural,
      total: roll.roll.total,
      dc: roll.dc,
      success,
    },
    hurtPct: 0,
    damage: 0,
    crossed: false,
    text: '',
  };
  h.last = event;

  if (act === 'hush') {
    h.hushed = true;
    h.noise = success ? Math.max(0, h.noise - HUSH) : h.noise + SLIP;
    event.text = success
      ? `${who} hums, low and slow. Its breathing deepens.`
      : `${who} hums a wrong note. Its brow creases.`;
    return event;
  }

  const l = lootAt(h, square)!;
  if (act === 'study') {
    l.studied = true;
    l.known = success;
    if (!success) h.noise += SLIP;
    event.text = !success
      ? `The lid creaks under ${who}'s fingers, and tells nothing.`
      : l.prize
        ? `No teeth in this one. ${who} sees what is inside.`
        : `${who} sees the lid breathe. This one bites.`;
    return event;
  }

  const first = h.tries++ === 0;
  if (!l.prize) {
    l.known = true;
    h.noise += BITE;
    if (!success) event.hurtPct = spikePct(h.danger);
    event.text = success
      ? `The chest has teeth! ${who} snatches the hand back in time, but it snaps shut like a door slamming.`
      : `The chest has teeth! It bites down on ${who}.`;
  } else {
    l.gone = true;
    h.carried[who]++;
    if (natural !== 20) h.noise += success ? l.noise : 2 * l.noise;
    event.text =
      natural === 20
        ? `${who} lifts it without a sound.`
        : success
          ? `${who} eases it free.`
          : `It slips and rings on the stone, and ${who} grabs it.`;
  }
  if (first) {
    event.text += ' The sleeper does not stir: the first piece is free.';
  } else if (new Seed(`${h.seed}:draw:${event.n}`).nextFloat() * (h.noise + CALM) < h.noise) {
    h.stirs++;
    event.drew = 'dark';
    event.crossed = isAwake(h);
    event.text += event.crossed
      ? ` A dark stone. ${h.sleeper.name} opens its eyes.`
      : ` A dark stone. ${h.sleeper.name} stirs, and settles.`;
  } else {
    event.drew = 'pale';
    event.text += ' A pale stone. It sleeps on.';
  }
  return event;
}

const wordsFor = ({ prize, kind }: Loot): Pick<LootView, 'what' | 'note'> =>
  !prize
    ? {}
    : prize.item
      ? { what: prize.item.name, note: prize.item.note }
      : kind === 'embers'
        ? { what: `${prize.embers} Emberstone` }
        : { what: `${prize.gold} gp` };

export function hoardView(h: Hoard, heroes: BoardHero<HoardAct>[]): HoardView {
  return {
    width: W,
    height: H,
    sleeper: h.sleeper,
    den: h.den,
    loot: h.loot
      .filter((l) => !l.gone)
      .map((l) => ({
        kind: l.kind,
        square: l.square,
        noise: l.noise,
        studied: l.studied,
        bites: l.known && !l.prize,
        ...(l.known ? wordsFor(l) : {}),
      })),
    noise: h.noise,
    calm: CALM,
    stirs: h.stirs,
    awake: isAwake(h),
    free: h.tries === 0,
    hushed: h.hushed,
    due: h.due,
    heroes: heroes.map((o) => ({ ...o, carried: h.carried[o.name] })),
    reach: hoardReach(h),
    danger: h.danger,
    last: h.last && { ...h.last },
  };
}
