/**
 * The Smith's Wager (docs/core-gameplay-design.md §7.3): pay for a piece of work, then do it. Three
 * good strikes finish it and two more make a masterwork, but a miss leaves a flaw, the metal cools
 * every heat, whoever works one heat has to rest the next, and a soot imp is after the Emberstone.
 * A flaw never ruins a thing: it gives with one hand and takes with the other.
 *
 * Pure rules. The caller supplies the dice, takes the payment, and hands over what was made.
 *
 * @module game/rooms/forge
 */

import type { Ability, InventoryItem } from '../../engine/character';
import { TUNING } from '../config/tuning';
import { Seed } from '../rng/seed';
import { nearOf, wayBeside } from './paces';
import type { BoardEvent, BoardHero } from './pressureFloor';
import type { CheckResultView } from './skillCheck';

export type LayAct = `lay:${number}`;
export type ForgeAct = 'strike' | 'true' | 'bellows' | 'chase' | LayAct;
export const FORGE_CHECK: Record<
  Exclude<ForgeAct, LayAct>,
  { skill?: string; ability?: Ability; tags: string[] }
> = {
  strike: { skill: 'Athletics', tags: ['might'] },
  true: { skill: 'Sleight of Hand', tags: ['agility'] },
  bellows: { ability: 'con', tags: ['might'] },
  chase: { skill: 'Acrobatics', tags: ['agility'] },
};
const JOBS = Object.keys(FORGE_CHECK) as Array<Exclude<ForgeAct, LayAct>>;
export const isLay = (act: ForgeAct): act is LayAct => act.startsWith('lay:');
export const layIndex = (act: LayAct) => Number(act.slice(4));

const { WIDTH: W, HEIGHT: H, ENOUGH, MASTER, IMP } = TUNING.FORGE.WAGER;
const NEAR = nearOf(W, H);
const sq = (x: number, y: number) => y * W + x;
export const PLACES = { anvil: sq(4, 2), bellows: sq(1, 1), stones: sq(1, 4) };
/** Where the imp is, that many paces from the Emberstone. */
export const impAt = (paces: number) => PLACES.stones + 2 * paces;
const TRACK = Array.from({ length: 2 * IMP }, (_, k) => PLACES.stones + 1 + k);
/** Nobody stands here: the furnace is in the back row, and the imp's way has to be clear. */
const KEEP_OFF = new Set([
  ...Object.values(PLACES),
  ...TRACK,
  ...Array.from({ length: W }, (_, x) => x),
]);
const SEATS = [sq(3, 1), sq(5, 1), sq(3, 3), sq(5, 3), sq(2, 2), sq(6, 2)];

type Bonus = 'acBonus' | 'attackBonus' | 'damageBonus' | 'savingThrowBonus' | 'abilityCheckBonus';
/** What a flaw or a masterwork adds to a thing. */
export interface Finish {
  name: string;
  bonus: Partial<Record<Bonus, number>>;
}
export type WorkKind = 'weapon' | 'armor' | 'trinket';
export const FLAWS: Record<WorkKind, Finish[]> = {
  weapon: [
    { name: 'Heavy', bonus: { damageBonus: 2, attackBonus: -1 } },
    { name: 'Wicked', bonus: { damageBonus: 1, acBonus: -1 } },
    { name: 'Thin', bonus: { attackBonus: 1, damageBonus: -2 } },
  ],
  armor: [
    { name: 'Thick', bonus: { acBonus: 1, abilityCheckBonus: -2 } },
    { name: 'Barbed', bonus: { damageBonus: 1, savingThrowBonus: -1 } },
    { name: 'Stiff', bonus: { savingThrowBonus: 1, attackBonus: -1 } },
  ],
  trinket: [
    { name: 'Restless', bonus: { abilityCheckBonus: 1, savingThrowBonus: -1 } },
    { name: 'Glaring', bonus: { attackBonus: 1, acBonus: -1 } },
    { name: 'Bitter', bonus: { damageBonus: 1, savingThrowBonus: -1 } },
  ],
};
export const MASTERWORK: Record<WorkKind, Finish> = {
  weapon: { name: 'Masterwork', bonus: { damageBonus: 1 } },
  armor: { name: 'Masterwork', bonus: { savingThrowBonus: 1 } },
  trinket: { name: 'Masterwork', bonus: { abilityCheckBonus: 1 } },
};
const BONUS_NAMES: Record<Bonus, string> = {
  acBonus: 'AC',
  attackBonus: 'to hit',
  damageBonus: 'damage',
  savingThrowBonus: 'to saves',
  abilityCheckBonus: 'to checks',
};
/** "Heavy (+2 damage, -1 to hit)". */
export const finishText = ({ name, bonus }: Finish) =>
  `${name} (${(Object.entries(bonus) as Array<[Bonus, number]>)
    .map(([k, n]) => `${n > 0 ? '+' : '−'}${Math.abs(n)} ${BONUS_NAMES[k]}`)
    .join(', ')})`;
/** Put these on an item or a trait. */
export function addFinishes(to: Partial<Record<Bonus, number>>, finishes: Finish[]): void {
  for (const { bonus } of finishes)
    for (const [k, n] of Object.entries(bonus) as Array<[Bonus, number]>) to[k] = (to[k] ?? 0) + n;
}

/** Something that could be made here. */
export interface Work {
  op: 'enhance' | 'reforge' | 'temper';
  pcName?: string;
  itemName?: string;
  kind: WorkKind;
  label: string;
  /** What comes of it, in a line. */
  gives: string;
  ember: number;
  gold: number;
  /** Why it cannot be started, if it cannot. */
  no?: string;
}
export const kindOf = (slot: InventoryItem['slot']): WorkKind =>
  slot === 'weapon' ? 'weapon' : slot === 'armor' || slot === 'shield' ? 'armor' : 'trinket';

export const HEATS = ['cold', 'red', 'yellow', 'white'] as const;

export interface Forge {
  seed: string;
  /** Pieces of work begun, so each has its own flaws in store. */
  begun: number;
  work?: Work;
  /** Good strikes so far. */
  shape: number;
  /** Index into `HEATS`. */
  heat: number;
  /** Flaws it has, and those still in store, next first. */
  flaws: Finish[];
  store: Finish[];
  /** Paces between the imp and the Emberstone. */
  imp: number;
  /** Who worked this heat, and who worked the last one. */
  worked: string[];
  tired: string[];
  at: Record<string, number>;
  last?: BoardEvent<ForgeAct>;
}

export interface SmithHero extends BoardHero<ForgeAct> {
  /** Worked this heat, or is getting over the last. */
  busy: boolean;
}

export interface ForgeBoardView {
  width: number;
  height: number;
  work?: Work;
  /** What could be started, when nothing is on the anvil. */
  works: Work[];
  shape: number;
  heat: number;
  flaws: Finish[];
  next?: Finish;
  imp: number;
  stones: number;
  heroes: SmithHero[];
  reach: number[];
  danger: number;
  last?: Forge['last'];
}

export const buildForge = (seed: string, heroes: string[]): Forge => ({
  seed,
  begun: 0,
  shape: 0,
  heat: 0,
  flaws: [],
  store: [],
  imp: IMP,
  worked: [],
  tired: [],
  at: Object.fromEntries(heroes.map((n, k) => [n, SEATS[k % SEATS.length]])),
});

/** Put a piece of work on the anvil. `has` names what the thing already carries. */
export function layWork(f: Forge, work: Work, has: string[] = []): void {
  f.work = work;
  f.shape = 0;
  f.heat = 1;
  f.flaws = [];
  f.imp = IMP;
  f.store = new Seed(`${f.seed}:flaws:${f.begun++}`)
    .shuffle([...FLAWS[work.kind]])
    .filter((flaw) => !has.some((h) => h.startsWith(flaw.name)));
}
/** Clear the anvil, saying what became of the work. */
export function clearWork(f: Forge, text: string): void {
  f.work = undefined;
  f.heat = 0;
  f.shape = 0;
  f.flaws = [];
  f.last = quiet(f, text);
}
/** Something that happened without anybody rolling for it. */
function quiet(f: Forge, text: string): BoardEvent<ForgeAct> {
  const who = Object.keys(f.at)[0];
  return {
    n: (f.last?.n ?? 0) + 1,
    who,
    act: 'strike',
    square: PLACES.anvil,
    path: [f.at[who]],
    hurtPct: 0,
    damage: 0,
    crossed: false,
    text,
  };
}

export const isDone = (f: Pick<Forge, 'shape'>) => f.shape >= ENOUGH;
export const isMaster = (f: Pick<Forge, 'shape'>) => f.shape >= MASTER;
/** Everything the finished thing carries. */
export const finishesOf = (f: Forge): Finish[] => [
  ...(isMaster(f) ? [MASTERWORK[f.work!.kind]] : []),
  ...f.flaws,
];

export const forgePlace = (f: Pick<Forge, 'imp'>, act: ForgeAct) =>
  act === 'bellows' ? PLACES.bellows : act === 'chase' ? impAt(f.imp) : PLACES.anvil;
export const forgeReach = (f: Pick<Forge, 'work' | 'imp'>) => [
  PLACES.anvil,
  ...(f.work ? [PLACES.bellows] : []),
  ...(f.work && f.imp < IMP ? [impAt(f.imp)] : []),
];
export const forgeActs = (works: Work[]): ForgeAct[] => [
  ...JOBS,
  ...works.map((_, k): LayAct => `lay:${k}`),
];

/** Worked this heat, or the last. A lone survivor skips the second, or the metal is always cold again. */
const resting = (f: Forge, who: string, up: number) =>
  f.worked.includes(who) || (up > 1 && f.tired.includes(who));

/** Why this job cannot be done as things stand, or null when it can. */
export function jobRefusal(
  f: Pick<Forge, 'shape' | 'heat' | 'flaws' | 'imp'>,
  act: ForgeAct,
): string | null {
  if (act === 'strike') {
    if (isMaster(f)) return 'It is as good as it can be.';
    return f.heat < 2 ? 'Too cold to shape. Pump the bellows first.' : null;
  }
  if (act === 'true') return f.flaws.length ? null : 'It has no flaws.';
  if (act === 'bellows') return f.heat >= 3 ? 'It is white-hot already.' : null;
  return act === 'chase' && f.imp >= IMP ? 'It is as far off as it goes.' : null;
}

export function forgeRefusal(
  f: Forge,
  works: Work[],
  who: string,
  act: ForgeAct,
  square: number,
  free: string[],
): string | null {
  if (!free.includes(who)) return `${who} cannot act`;
  if (forgePlace(f, act) !== square) return 'that is not done there';
  if (isLay(act)) {
    const work = works[layIndex(act)];
    if (f.work) return 'there is something on the anvil';
    return work ? (work.no ?? null) : 'there is no such work';
  }
  if (!f.work) return 'there is nothing on the anvil';
  if (resting(f, who, free.length)) return `${who} has to rest`;
  return jobRefusal(f, act);
}

const SAID: Record<Exclude<ForgeAct, LayAct>, [string, string]> = {
  strike: ['strikes true', 'strikes badly'],
  true: ['works a flaw back out', 'cannot work the flaw out'],
  bellows: ['pumps hard, and the fire roars', 'pumps, and runs out of breath'],
  chase: ['sends the imp back up the chimney', 'swipes at the imp, and misses'],
};
const said = (list: Finish[]) => list.map((x) => finishText(x)).join(', ');

/** Do a job, or start a piece of work, changing `f`. */
export function tryForge(
  f: Forge,
  works: Work[],
  who: string,
  act: ForgeAct,
  square: number,
  check: () => CheckResultView,
): BoardEvent<ForgeAct> {
  const event: BoardEvent<ForgeAct> = {
    n: (f.last?.n ?? 0) + 1,
    who,
    act,
    square,
    path: [f.at[who]],
    hurtPct: 0,
    damage: 0,
    crossed: false,
    text: '',
  };
  f.last = event;
  if (isLay(act)) {
    event.text = `${works[layIndex(act)].label}: it goes on the anvil, red-hot.`;
    return event;
  }
  event.path = wayBeside(NEAR, KEEP_OFF, f.at, who, [square]);
  f.at[who] = event.path[event.path.length - 1];
  f.worked.push(who);
  const roll = check();
  const natural = roll.roll.chosen;
  const success = natural === 20 || (roll.success && natural !== 1);
  event.roll = {
    skill: FORGE_CHECK[act].skill ?? 'Constitution',
    natural,
    total: roll.roll.total,
    dc: roll.dc,
    success,
  };
  event.text = `${who} ${SAID[act][success ? 0 : 1]}.`;
  if (act === 'strike') {
    const hard = f.heat === 3 ? 2 : 1;
    if (success) f.shape = Math.min(MASTER, f.shape + hard);
    else {
      const got = f.store.splice(0, hard);
      f.flaws.push(...got);
      event.text += got.length ? ` It is now ${said(got)}.` : ' It has all the flaws it can take.';
    }
  } else if (act === 'true' && success) f.store.unshift(f.flaws.pop()!);
  else if (act === 'bellows') f.heat = Math.min(3, f.heat + (success ? 2 : 1));
  else if (act === 'chase' && success) {
    event.others = [{ id: IMP_NAME, path: trackTo(f.imp, IMP) }];
    f.imp = IMP;
  }
  return event;
}

export const IMP_NAME = 'Soot imp';
const trackTo = (from: number, to: number) => {
  const [a, b] = [impAt(from), impAt(to)];
  return Array.from({ length: Math.abs(b - a) + 1 }, (_, k) => a + k * Math.sign(b - a));
};

/** On to the next heat, changing `f`. `stones` is the Emberstone the party has lying there. */
export function passHeat(f: Forge, stones: number): { stolen: boolean; text: string } {
  const from = f.imp--;
  const there = f.imp <= 0;
  const stolen = there && stones > 0;
  f.heat = Math.max(1, f.heat - 1);
  f.tired = f.worked;
  f.worked = [];
  let text = `The metal cools to ${HEATS[f.heat]}.`;
  if (stolen) text += ' The imp grabs an Emberstone and is gone up the chimney.';
  else if (there) {
    // Nothing to steal: it takes it out on the work.
    const got = f.store.splice(0, 1);
    f.flaws.push(...got);
    text += ` The imp finds no Emberstone, and jumps on the metal.${got.length ? ` It is now ${said(got)}.` : ''}`;
  } else text += ' The imp creeps closer.';
  f.last = { ...quiet(f, text), others: [{ id: IMP_NAME, path: trackTo(from, f.imp) }] };
  if (there) f.imp = IMP;
  return { stolen, text };
}

export function forgeBoardView(
  f: Forge,
  works: Work[],
  stones: number,
  heroes: BoardHero<ForgeAct>[],
): ForgeBoardView {
  return {
    width: W,
    height: H,
    work: f.work,
    works: f.work ? [] : works,
    shape: f.shape,
    heat: f.heat,
    flaws: [...f.flaws],
    next: f.store[0],
    imp: f.imp,
    stones,
    heroes: heroes.map((h) => ({
      ...h,
      busy: resting(f, h.name, heroes.filter((x) => !x.down).length),
    })),
    reach: forgeReach(f),
    danger: 0,
    last: f.last && { ...f.last },
  };
}
