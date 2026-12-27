/**
 * The Long Watch (docs/core-gameplay-design.md §20): a night in the dungeon, played a watch at a
 * time. Everyone sleeps unless they are given something to do, and two watches out of three asleep
 * are what a full rest takes. Eyes come closer in the dark each watch. Beasts keep back from a high
 * fire and raiders are drawn to one, so it pays to have somebody find out which they are, and wood
 * is short. What the jobs earn is paid at dawn. Some nights a stranger offers to sit up instead.
 *
 * Pure rules. The caller supplies the dice, sends the attack, and pays out at dawn.
 *
 * @module game/rooms/camp
 */

import { TUNING } from '../config/tuning';
import { Seed } from '../rng/seed';
import { nearOf, wayBeside } from './paces';
import type { BoardEvent, BoardHero } from './pressureFloor';
import type { CheckResultView } from './skillCheck';

export type FireAct = 'low' | 'steady' | 'high';
export type CampAct =
  FireAct | 'watch' | 'gather' | 'cook' | 'brew' | 'tale' | 'pray' | 'read' | 'welcome';

/** In order: each level burns that many logs a watch. */
export const FIRES: FireAct[] = ['low', 'steady', 'high'];
export const isFire = (act: CampAct): act is FireAct => FIRES.includes(act as FireAct);

/** What each job rolls. Seeing to the fire and making room for a stranger take no skill. */
export const CAMP_CHECK: Record<
  Exclude<CampAct, FireAct | 'welcome'>,
  { skill: string; tags: string[] }
> = {
  watch: { skill: 'Perception', tags: ['perception'] },
  gather: { skill: 'Athletics', tags: ['might'] },
  cook: { skill: 'Survival', tags: ['survival'] },
  brew: { skill: 'Nature', tags: ['lore'] },
  tale: { skill: 'Performance', tags: ['social'] },
  pray: { skill: 'Religion', tags: ['lore'] },
  read: { skill: 'Insight', tags: ['perception'] },
};
export const CAMP_ACTS: CampAct[] = [
  ...FIRES,
  'tale',
  'watch',
  'gather',
  'cook',
  'brew',
  'pray',
  'read',
  'welcome',
];
/** Jobs that need a fire to do them at, and so keep it from being let down that watch. */
const AT_FIRE: CampAct[] = ['cook', 'brew', 'tale', 'pray'];

const { WIDTH: W, HEIGHT: H, WATCHES, ENOUGH, LOGS, COST, PACES, CREEP, STRANGER } = TUNING.CAMP;
const NEAR = nearOf(W, H);
const sq = (x: number, y: number) => y * W + x;
/** Where each job is done. The fire is seen to, and the tale told, at the fire itself. */
export const PLACES = {
  tale: sq(4, 2),
  watch: sq(6, 3),
  gather: sq(0, 1),
  cook: sq(4, 0),
  brew: sq(6, 0),
  pray: sq(0, 3),
  stranger: sq(4, 4),
};
const BEDS = [sq(3, 1), sq(3, 3), sq(5, 3), sq(2, 2), sq(5, 1), sq(2, 1)];
export const placeOf = (act: CampAct) =>
  isFire(act) ? PLACES.tale : PLACES[act === 'read' || act === 'welcome' ? 'stranger' : act];

/** How many pairs of eyes there are, and where, `near` paces short of the camp. */
export const eyesAt = (near: number) => [1, 2, 3].map((y) => sq(6 + near, y));
/** Whether the fire lights this square. */
export const isLit = (i: number, fire: number) =>
  Math.hypot((i % W) - (PLACES.tale % W), Math.floor(i / W) - Math.floor(PLACES.tale / W)) <=
  1.5 + 1.5 * fire;

export type StrangerKind = 'pilgrim' | 'mapmaker' | 'thief';
export type Kin = 'beasts' | 'raiders';
export const KIN_TYPES: Record<Kin, readonly string[]> = {
  beasts: ['beast', 'monstrosity'],
  raiders: ['humanoid', 'giant'],
};

export interface Camp {
  seed: string;
  /** Watches gone by. */
  watch: number;
  logs: number;
  /** 0 to 2, as in `FIRES`: also how many logs it burns this watch. */
  fire: number;
  kin: Kin;
  /** Whether the party knows what is out there. */
  known: boolean;
  /** Paces between it and the camp. */
  near: number;
  /** How each job done went. */
  done: Partial<Record<CampAct, boolean>>;
  /** Watches each hero has slept through. */
  slept: Record<string, number>;
  /** Who is up this watch. */
  busy: string[];
  /** This watch, somebody is working at the fire. */
  hot: boolean;
  /** This watch, somebody made a racket. */
  noisy: boolean;
  /** This watch, the stranger is sitting up. */
  guest: boolean;
  /** The stranger sat up with nobody else awake. */
  alone: boolean;
  /** Somebody in the party is cursed: there is something to pray for. */
  cursed: boolean;
  stranger?: { kind: StrangerKind; known: boolean };
  at: Record<string, number>;
  last?: BoardEvent<CampAct>;
}

export interface CampHero extends BoardHero<CampAct> {
  slept: number;
  /** Up this watch, with their job done. */
  busy: boolean;
}

export interface CampView {
  width: number;
  height: number;
  watch: number;
  logs: number;
  fire: number;
  near: number;
  /** Only once they know. */
  kin?: Kin;
  /** Somebody is up, stranger included. */
  guarded: boolean;
  noisy: boolean;
  hot: boolean;
  done: Camp['done'];
  cursed: boolean;
  /** `kind` only once somebody has read them. */
  stranger?: { kind?: StrangerKind };
  heroes: CampHero[];
  reach: number[];
  danger: number;
  last?: Camp['last'];
}

export const costOf = (act: CampAct) => (COST as Partial<Record<CampAct, number>>)[act] ?? 0;
const bedOf = (names: string[]) =>
  Object.fromEntries(names.map((n, k) => [n, BEDS[k % BEDS.length]]));

export function buildCamp(seed: string, heroes: string[], cursed: boolean): Camp {
  const rng = new Seed(seed);
  return {
    seed,
    watch: 0,
    logs: LOGS,
    fire: 1,
    kin: rng.choice<Kin>(['beasts', 'raiders']),
    known: false,
    near: PACES,
    done: {},
    slept: Object.fromEntries(heroes.map((n) => [n, 0])),
    busy: [],
    hot: false,
    noisy: false,
    guest: false,
    alone: false,
    cursed,
    stranger: rng.chance(STRANGER)
      ? { kind: rng.choice<StrangerKind>(['pilgrim', 'mapmaker', 'thief']), known: false }
      : undefined,
    at: bedOf(heroes),
  };
}

/** Paces they come closer this watch, fewest and most: the same once it is known what they are. */
export function creep(
  c: Pick<Camp, 'noisy'> & { kin?: Kin; guarded: boolean },
  fire: number,
): [number, number] {
  const more = (c.guarded ? 0 : 1) + (c.noisy ? 1 : 0);
  const by = (c.kin ? [c.kin] : (['beasts', 'raiders'] as const)).map((k) => CREEP[k][fire] + more);
  return [Math.min(...by), Math.max(...by)];
}

const onOffer = (c: Camp) =>
  CAMP_ACTS.filter((a) => {
    if (isFire(a) || a === 'watch') return true;
    if (a in c.done || (a === 'pray' && !c.cursed)) return false;
    if (a === 'read') return !!c.stranger && !('welcome' in c.done);
    return a !== 'welcome' || !!c.stranger;
  });
export const campReach = (c: Camp) => [...new Set(onOffer(c).map(placeOf))];

/** Why this cannot be done with the wood there is, or null when it can. */
export function woodRefusal(c: Pick<Camp, 'logs' | 'fire' | 'hot'>, act: CampAct): string | null {
  if (isFire(act)) {
    const level = FIRES.indexOf(act);
    if (level === c.fire) return 'That is how it burns now.';
    if (!level && c.hot) return 'Somebody is working at it this watch.';
    return level > c.logs ? 'Not enough wood left.' : null;
  }
  const atFire = AT_FIRE.includes(act);
  if (atFire && !c.fire) return 'The fire is too low. Build it up first.';
  // Work at the fire has to leave something to keep it in.
  return c.logs < costOf(act) + (atFire ? 1 : 0) ? 'Not enough wood left.' : null;
}

/** Why `who` may not do this, or null when they may. */
export function campRefusal(
  c: Camp,
  who: string,
  act: CampAct,
  square: number,
  free: string[],
): string | null {
  if (!free.includes(who)) return `${who} cannot act`;
  if (placeOf(act) !== square) return 'that is not done there';
  if (!onOffer(c).includes(act)) return 'that cannot be done now';
  // Anybody up can throw a log on, whatever else they are doing.
  if (!isFire(act) && act !== 'welcome' && c.busy.includes(who))
    return `${who} has done a job this watch`;
  return woodRefusal(c, act);
}

const SAID: Record<Exclude<CampAct, 'watch'>, [string, string]> = {
  low: ['lets the fire burn down to a glow', ''],
  steady: ['keeps the fire steady', ''],
  high: ['builds the fire up high', ''],
  gather: [
    'comes back with an armful of dry wood',
    'finds one damp log, and makes a racket doing it',
  ],
  cook: ['makes something that smells of home', 'burns it, but it is hot'],
  brew: ['has something good on the simmer', 'boils it down to something weak'],
  tale: [
    'tells it so well that nobody notices the cold',
    'loses the thread, and laughs about it alone',
  ],
  pray: ['prays, and something listens', 'prays, and hears only the fire'],
  read: ['looks the stranger over', 'cannot make the stranger out'],
  welcome: ['shares the fire, and the stranger sits up to keep watch', ''],
};
const TRUTH: Record<StrangerKind, string> = {
  pilgrim: 'A pilgrim, and an honest one.',
  mapmaker: 'Ink on the fingers: a mapmaker, and honest.',
  thief: 'Those eyes are on the purse, not the fire: a thief.',
};
const SEEN: Record<Kin, string> = {
  beasts: 'Beasts: a high fire keeps them back',
  raiders: 'Raiders: they are coming to the firelight',
};

/** Whether this owes a roll. Once it is known what is out there, sitting up is only sitting up. */
export const rolls = (act: CampAct, known: boolean): act is keyof typeof CAMP_CHECK =>
  act in CAMP_CHECK && !(act === 'watch' && known);

/** Do it, changing `c`. `check` rolls a skill for `who`; it is called only when a roll is owed. */
export function tryCamp(
  c: Camp,
  who: string,
  act: CampAct,
  square: number,
  check: () => CheckResultView,
): BoardEvent<CampAct> {
  const event: BoardEvent<CampAct> = {
    n: (c.last?.n ?? 0) + 1,
    who,
    act,
    square,
    path: [c.at[who]],
    hurtPct: 0,
    damage: 0,
    crossed: false,
    text: '',
  };
  c.last = event;
  if (isFire(act)) {
    c.fire = FIRES.indexOf(act);
    event.text = `${who} ${SAID[act][0]}.`;
    return event;
  }
  if (act === 'welcome') c.guest = true;
  else {
    const props = new Set(
      Object.entries(PLACES).flatMap(([k, i]) => (k === 'stranger' && !c.stranger ? [] : [i])),
    );
    event.path = wayBeside(NEAR, props, c.at, who, [square]);
    c.at[who] = event.path[event.path.length - 1];
    c.busy.push(who);
  }
  let success = true;
  if (rolls(act, c.known)) {
    const roll = check();
    const natural = roll.roll.chosen;
    success = natural === 20 || (roll.success && natural !== 1);
    event.roll = {
      skill: CAMP_CHECK[act].skill,
      natural,
      total: roll.roll.total,
      dc: roll.dc,
      success,
    };
  }
  if (act === 'watch') {
    event.text = c.known
      ? `${who} sits up, facing the dark.`
      : success
        ? `${who} makes them out. ${SEEN[c.kin]}.`
        : `${who} sees eyes out there, and nothing else.`;
    c.known ||= success;
    return event;
  }
  c.done[act] = success;
  c.logs -= costOf(act);
  c.hot ||= AT_FIRE.includes(act);
  if (act === 'gather') {
    c.logs += success ? 2 : 1;
    c.noisy = !success;
  }
  c.fire = Math.min(c.fire, c.logs);
  event.text = `${who} ${SAID[act][success ? 0 : 1]}.`;
  if (act === 'read' && success) {
    c.stranger!.known = true;
    event.text += ` ${TRUTH[c.stranger!.kind]}`;
  }
  return event;
}

export const isDawn = (c: Camp) => c.watch >= WATCHES;

/** Let the watch go by, changing `c`: they come closer, the fire burns, and the idle sleep. */
export function passWatch(c: Camp): { attacked: boolean; awake: string[]; text: string } {
  const awake = c.busy;
  const [paces] = creep({ ...c, guarded: awake.length > 0 || c.guest }, c.fire);
  c.near = Math.max(0, c.near - paces);
  const attacked = !c.near;
  if (c.guest) c.alone = !awake.length;
  if (!attacked) for (const n in c.slept) if (!awake.includes(n)) c.slept[n]++;
  // How they take a low fire or a high one gives them away.
  const told = !c.known && c.fire !== 1;
  c.known ||= told;
  c.logs -= c.fire;
  c.fire = Math.min(c.fire, c.logs);
  c.watch++;
  c.busy = [];
  c.hot = c.noisy = c.guest = false;
  c.at = bedOf(Object.keys(c.at));
  const text = attacked
    ? `They come in out of the dark. ${awake.length ? `Ready for them: ${awake.join(', ')}.` : 'Nobody is awake.'}`
    : isDawn(c)
      ? 'Dawn, and whatever was out there has gone.'
      : `The watch passes, and the eyes ${paces ? `come ${paces} closer` : 'keep their distance'}.${told ? ` ${SEEN[c.kin]}.` : ''}`;
  const who = Object.keys(c.at)[0];
  c.last = {
    n: (c.last?.n ?? 0) + 1,
    who,
    act: 'watch',
    square: PLACES.tale,
    path: [c.at[who]],
    hurtPct: 0,
    damage: 0,
    crossed: false,
    text,
  };
  return { attacked, awake, text };
}

/** With the attack beaten off, everyone sleeps through what is left of the night. */
export function sleepIn(c: Camp): Camp {
  const slept = Object.fromEntries(
    Object.entries(c.slept).map(([n, s]) => [n, s + WATCHES - c.watch]),
  );
  return { ...c, slept };
}

/** Watches `who` will have slept by dawn, if they get up now and sleep after. */
export const sleepLeft = (v: { watch: number }, h: { slept: number }) =>
  h.slept + WATCHES - v.watch - 1;
export const restFrom = (slept: number) =>
  slept >= ENOUGH ? 'fully rested' : slept ? 'half-rested' : 'exhausted';

export function campView(c: Camp, heroes: BoardHero<CampAct>[]): CampView {
  return {
    width: W,
    height: H,
    watch: c.watch,
    logs: c.logs,
    fire: c.fire,
    near: c.near,
    ...(c.known ? { kin: c.kin } : {}),
    guarded: c.busy.length > 0 || c.guest,
    noisy: c.noisy,
    hot: c.hot,
    done: { ...c.done },
    cursed: c.cursed,
    stranger: c.stranger && { ...(c.stranger.known ? { kind: c.stranger.kind } : {}) },
    heroes: heroes.map((h) => ({ ...h, slept: c.slept[h.name], busy: c.busy.includes(h.name) })),
    reach: campReach(c),
    danger: 0,
    last: c.last && { ...c.last },
  };
}
