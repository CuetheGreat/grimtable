/**
 * The Hall of Darkness (docs/core-gameplay-design.md §6.10): the far door is barred, and the chain
 * that lifts the bar hangs in the den of something blind that hunts by sound. Creeping where it is
 * not is free. Moving right beside it takes a roll, and so does dashing. A thrown stone draws it
 * off, or, thrown badly, draws it to whoever threw it; and pulling the chain brings it back. So
 * the thinking is in where to make a noise, when, and who had better be the one to make it.
 *
 * Pure rules. The caller supplies the dice and takes the hit points. Nothing here is hidden: the
 * thing always does what `huntPath` says, so the UI can show its next move.
 *
 * @module game/rooms/darkHall
 */

import { TUNING } from '../config/tuning';
import { Seed } from '../rng/seed';
import type { Act } from './events';
import { spikePct, type BoardEvent, type BoardHero } from './pressureFloor';
import type { CheckResultView } from './skillCheck';

export type DarkAct = 'creep' | 'dash' | 'throw';

/** What each approach rolls, when it has to. */
export const DARK_CHECK: Record<DarkAct, { skill: string; tags: string[] }> = {
  creep: { skill: 'Stealth', tags: ['stealth', 'agility'] },
  dash: { skill: 'Acrobatics', tags: ['agility'] },
  throw: { skill: 'Sleight of Hand', tags: ['agility'] },
};

export interface Hunter {
  square: number;
  /** Where it goes when it hears nothing, and where the chain hangs. */
  den: number;
  /** The noise it is making for. */
  heard: number | null;
  /** Turns it will stay where it is. */
  dazed: number;
}

export interface DarkHall {
  pillars: number[];
  door: number;
  /** Until somebody has pulled the chain. */
  barred: boolean;
  hunter: Hunter;
  stones: number;
  /** Squares each hero creeps in a turn: darksight goes further. */
  pace: Record<string, number>;
  at: Record<string, number>;
  danger: number;
  open: boolean;
  last?: BoardEvent<DarkAct>;
}

export interface DarkHero extends BoardHero<DarkAct> {
  pace: number;
}
export interface DarkView {
  width: number;
  height: number;
  pillars: number[];
  door: number;
  barred: boolean;
  hunter: Hunter;
  stones: number;
  open: boolean;
  heroes: DarkHero[];
  reach: number[];
  danger: number;
  last?: DarkHall['last'];
}

const { WIDTH: W, HEIGHT: H, PACE, SIGHTED, DASH, THROW, HUNT, HOME } = TUNING.PUZZLE.DARK;
export const HUNTER = 'The Listener';

const gap = (a: number, b: number) =>
  Math.max(Math.abs((a % W) - (b % W)), Math.abs(Math.floor(a / W) - Math.floor(b / W)));
const squares = Array.from({ length: W * H }, (_, i) => i);
const NEAR = squares.map((i) => squares.filter((n) => gap(i, n) === 1));
/** Close enough for it to hear cloth move. */
export const isBeside = (hunter: number, square: number) => gap(hunter, square) <= 1;

/** Steps from every square to `goal`, round the pillars. */
function distances(goal: number, blocked: ReadonlySet<number>): number[] {
  const d = squares.map(() => Infinity);
  d[goal] = 0;
  const queue = [goal];
  for (const i of queue)
    for (const n of NEAR[i])
      if (d[n] === Infinity && !blocked.has(n)) {
        d[n] = d[i] + 1;
        queue.push(n);
      }
  return d;
}

/** Its next move, start included. It never steps onto anybody. */
export function huntPath(
  { square, den, heard, dazed }: Hunter,
  pillars: readonly number[],
  taken: readonly number[],
  to = (goal: number) => distances(goal, new Set(pillars)),
): number[] {
  if (dazed) return [square];
  const d = to(heard ?? den);
  const path = [square];
  for (let k = heard == null ? HOME : HUNT, i = square; k > 0 && d[i] > 0; k--) {
    i = NEAR[i].reduce((a, b) => (d[b] < d[a] ? b : a));
    path.push(i);
  }
  while (path.length > 1 && taken.includes(path[path.length - 1])) path.pop();
  return path;
}

/** The hunter after that move: a noise it has got to, or as near as it can, holds it no longer. */
function moved(
  h: Hunter,
  pillars: readonly number[],
  taken: readonly number[],
  to?: (goal: number) => number[],
) {
  const path = huntPath(h, pillars, taken, to);
  const square = path[path.length - 1];
  const found = h.heard != null && (h.heard === square || isBeside(square, h.heard));
  const next: Hunter = {
    ...h,
    square,
    heard: found && !h.dazed ? null : h.heard,
    dazed: Math.max(0, h.dazed - 1),
  };
  return { path, next };
}

type Ground = Pick<DarkView, 'pillars' | 'hunter'>;

/**
 * The way `from` one square to another in at most `steps`, keeping clear of the hunter if it can.
 * `past` goes right under its claws when there is no other way, and even into its den while it is
 * at home: it can never keep anybody out for good.
 */
export function wayTo(
  g: Ground,
  from: number,
  to: number,
  steps: number,
  past = false,
): number[] | null {
  if (gap(from, to) > steps || from === to) return null;
  if (to === g.hunter.square && !(past && to === g.hunter.den)) return null;
  const walls = new Set(past ? g.pillars : [...g.pillars, g.hunter.square]);
  if (walls.has(to)) return null;
  const beside = squares.filter((i) => i !== from && isBeside(g.hunter.square, i));
  for (const blocked of [new Set([...walls, ...beside]), walls]) {
    if (blocked.has(to)) continue;
    const d = distances(to, blocked);
    // The start may itself be beside it; what counts is where the feet come down.
    const first = Math.min(...NEAR[from].map((n) => d[n])) + 1;
    if (first > steps) continue;
    const path = [from];
    for (let i = from; i !== to; path.push(i)) i = NEAR[i].reduce((a, b) => (d[b] < d[a] ? b : a));
    return path;
  }
  return null;
}
export const owesRoll = (g: Ground, path: readonly number[]) =>
  path.slice(1).some((i) => isBeside(g.hunter.square, i));

/**
 * Whether one hero of ordinary sight can pull the chain and get to the door and never be heard,
 * throwing at most `stones`, all of them well. Somebody else can always shuffle their feet while they wait.
 */
export function quietWay(
  h: Pick<DarkHall, 'pillars' | 'door' | 'hunter'>,
  from: number,
  stones: number,
): boolean {
  const walls = new Set(h.pillars);
  const known = new Map<number, number[]>();
  const to = (goal: number) => {
    if (!known.has(goal)) known.set(goal, distances(goal, walls));
    return known.get(goal)!;
  };
  const start = { at: from, hunter: h.hunter, stones, barred: true };
  const seen = new Set<number>();
  const queue = [start];
  const add = (at: number, hunter: Hunter, left: number, was: boolean) => {
    const clank = was && at === hunter.den;
    const { next } = moved(clank ? { ...hunter, heard: at } : hunter, h.pillars, [at], to);
    const barred = was && !clank;
    const key = (((at * 60 + next.square) * 60 + (next.heard ?? 59)) * 10 + left) * 2 + +barred;
    if (seen.has(key)) return;
    seen.add(key);
    queue.push({ at, hunter: next, stones: left, barred });
  };
  for (const s of queue) {
    add(s.at, s.hunter, s.stones, s.barred);
    // Everywhere it can creep to without coming beside the thing.
    let edge = [s.at];
    const near = new Set(edge);
    for (let k = 0; k < PACE; k++) {
      edge = edge
        .flatMap((i) => NEAR[i])
        .filter((i) => {
          if (near.has(i) || walls.has(i) || isBeside(s.hunter.square, i)) return false;
          return near.add(i);
        });
    }
    if (!s.barred && near.has(h.door)) return true;
    for (const i of near) add(i, s.hunter, s.stones, s.barred);
    if (s.stones)
      for (const i of squares)
        if (!walls.has(i) && i !== s.at && gap(s.at, i) <= THROW)
          add(s.at, { ...s.hunter, heard: i }, s.stones - 1, s.barred);
  }
  return false;
}

/** `sighted` are the heroes who see in the dark. */
export function buildDark(
  seed: string,
  act: Act,
  heroes: string[],
  sighted: readonly string[],
): DarkHall {
  const rng = new Seed(seed);
  const { PILLARS, STONES, DANGER } = TUNING.PUZZLE.DARK;
  const inner = squares.filter((i) => i % W > 1 && i % W < W - 1);
  for (;;) {
    const pillars = rng.shuffle([...inner]).slice(0, PILLARS[act]);
    const open = inner.filter((i) => i % W >= W / 2 && !pillars.includes(i));
    const den = rng.choice(open);
    const door = rng.nextInt(0, H - 1) * W + W - 1;
    const hunter: Hunter = { square: den, den, heard: null, dazed: 0 };
    const h = { pillars, door, hunter };
    const from = Math.floor(H / 2) * W;
    // It has to be in the way, and there has to be a way to fool it.
    if (quietWay(h, from, 0) || !quietWay(h, from, STONES[act])) continue;
    return {
      ...h,
      barred: true,
      stones: STONES[act],
      pace: Object.fromEntries(heroes.map((n) => [n, sighted.includes(n) ? SIGHTED : PACE])),
      at: Object.fromEntries(heroes.map((n, k) => [n, (k % H) * W])),
      danger: DANGER[act],
      open: false,
    };
  }
}

const reachOf = (h: Pick<DarkHall, 'pillars' | 'hunter'>) =>
  squares.filter((i) => !h.pillars.includes(i));

/** Why `who` may not do this, or null when they may. */
export function darkRefusal(
  h: DarkHall,
  who: string,
  act: DarkAct,
  square: number,
  free: string[],
): string | null {
  if (!free.includes(who)) return `${who} cannot act`;
  if (!squares.includes(square) || h.pillars.includes(square)) return 'there is only stone there';
  const from = h.at[who];
  if (act === 'throw') {
    if (!h.stones) return 'there are no stones left';
    if (square === from) return 'that is where they stand';
    return gap(from, square) > THROW ? 'that is too far to throw' : null;
  }
  if (Object.values(h.at).includes(square)) return 'somebody is standing there';
  const steps = act === 'creep' ? h.pace[who] : DASH;
  return wayTo(h, from, square, steps, act === 'dash') ? null : 'that is too far to go in one turn';
}

/** Do it, changing `h`. `check` rolls a skill for `who`; it is called only when a roll is owed. */
export function tryDark(
  h: DarkHall,
  who: string,
  act: DarkAct,
  square: number,
  check: () => CheckResultView,
): BoardEvent<DarkAct> {
  const from = h.at[who];
  const path =
    act === 'throw'
      ? [from]
      : wayTo(h, from, square, act === 'creep' ? h.pace[who] : DASH, act === 'dash')!;
  const event: BoardEvent<DarkAct> = {
    n: (h.last?.n ?? 0) + 1,
    who,
    act,
    square,
    path,
    hurtPct: 0,
    damage: 0,
    crossed: false,
    text: '',
  };
  h.last = event;
  const rolled = () => {
    const roll = check();
    const natural = roll.roll.chosen;
    const success = natural === 20 || (roll.success && natural !== 1);
    event.roll = {
      skill: DARK_CHECK[act].skill,
      natural,
      total: roll.roll.total,
      dc: roll.dc,
      success,
    };
    return { natural, success };
  };

  if (act === 'throw') {
    const { natural, success } = rolled();
    if (natural !== 20) h.stones--;
    h.hunter = { ...h.hunter, heard: success ? square : from, dazed: 0 };
    event.text = success
      ? `The stone clatters away in the dark, and something turns to listen.${natural === 20 ? ` ${who} finds another underfoot.` : ''}`
      : `The stone slips, and clatters at ${who}'s own feet.`;
  } else {
    h.at[who] = square;
    if (h.hunter.square === square) {
      // Straight into its den: it gives ground, but not much.
      const spare = NEAR[square].find(
        (i) => !h.pillars.includes(i) && !Object.values(h.at).includes(i),
      );
      h.hunter = { ...h.hunter, square: spare ?? from };
    }
    event.text = `${who} creeps on. Nothing stirs.`;
    if (act === 'dash' || owesRoll(h, path)) {
      const { natural, success } = rolled();
      if (success) {
        event.text =
          act === 'dash'
            ? `${who} runs for it, light as a cat.`
            : `${who} slips by, close enough to smell it.`;
        if (natural === 20) {
          h.hunter = { ...h.hunter, heard: null, dazed: 2 };
          event.text += ' It loses the trail altogether, and stands there, listening to nothing.';
        }
      } else {
        const slips = natural === 1 ? 2 : 1;
        event.hurtPct = spikePct(h.danger);
        h.danger += slips;
        h.hunter = { ...h.hunter, heard: square, dazed: 0 };
        event.text = `A foot scrapes stone. Claws find ${who} in the dark${slips > 1 ? ', and now it is furious' : ''}.`;
      }
    }
  }

  if (act !== 'throw' && h.barred && square === h.hunter.den) {
    h.barred = false;
    h.hunter = { ...h.hunter, heard: square };
    event.text += ` ${who} pulls the chain. Far off the bar lifts, with a clank that fills the hall.`;
  }
  if (act !== 'throw' && !h.barred && square === h.door) {
    h.open = event.crossed = true;
    event.text += ` ${who} throws the door wide, and light floods the hall.`;
    for (const [k, n] of Object.keys(h.at).entries()) h.at[n] = (k % H) * W + W - 1;
    // It does not care for the light.
    if (h.hunter.square % W === W - 1) h.hunter.square = h.hunter.den;
    return event;
  }
  const { path: hunt, next } = moved(h.hunter, h.pillars, Object.values(h.at));
  h.hunter = next;
  if (hunt.length > 1) event.others = [{ id: HUNTER, path: hunt }];
  return event;
}

/** Whether they got far enough for the hall to give something up. */
export const halfDark = (h: DarkHall) => !h.barred;

export function darkView(h: DarkHall, heroes: BoardHero<DarkAct>[]): DarkView {
  return {
    width: W,
    height: H,
    pillars: [...h.pillars],
    door: h.door,
    barred: h.barred,
    hunter: { ...h.hunter },
    stones: h.stones,
    open: h.open,
    heroes: heroes.map((o) => ({ ...o, pace: h.pace[o.name] })),
    reach: reachOf(h),
    danger: h.danger,
    last: h.last && { ...h.last },
  };
}

/** What `who` can do on `square`, as the player sees it: the way there, and whether it takes a roll. */
export function plan(v: DarkView, h: DarkHero, square: number, act: DarkAct) {
  if (act === 'throw')
    return v.stones && square !== h.square && gap(h.square, square) <= THROW
      ? { path: [h.square], roll: true }
      : null;
  if (v.heroes.some((o) => o.square === square)) return null;
  const path = wayTo(v, h.square, square, act === 'creep' ? h.pace : DASH, act === 'dash');
  return path && { path, roll: act === 'dash' || owesRoll(v, path) };
}

/** Where it would go next if `h` did this and it came off. */
export function foreseen(v: DarkView, h: DarkHero, square: number, act: DarkAct): number[] {
  const taken = v.heroes.map((o) => (o === h && act !== 'throw' ? square : o.square));
  const noise = act === 'throw' || (v.barred && square === v.hunter.den);
  const hunter = noise ? { ...v.hunter, heard: square } : v.hunter;
  return huntPath(hunter, v.pillars, taken);
}
