/**
 * The Pressure Floor (docs/core-gameplay-design.md §6.5): a floor of plates, some of them traps,
 * to be crossed from the left ledge to the right one. Every plate the party has stepped on shows
 * how many traps touch it, so a safe path can be worked out. Dice come in only where the player
 * is unsure or wrong: a plate that turns out to be safe never asks for a roll.
 *
 * Pure rules. The caller supplies the dice and takes the hit points; `floorView` is what the UI
 * sees, and never says where an unfound trap is.
 *
 * @module game/rooms/pressureFloor
 */

import { TUNING } from '../config/tuning';
import { Seed } from '../rng/seed';
import type { Act } from './events';
import type { CheckResultView } from './skillCheck';

/**
 * hidden: untouched. safe / trap: known, not stepped on. open: stepped on. held: a trap somebody
 * is keeping down. sprung: its spikes are up. broken: fallen away. Only open and held bear weight.
 */
export type PlateState = 'hidden' | 'safe' | 'trap' | 'open' | 'held' | 'sprung' | 'broken';
export type PlateAct = 'step' | 'brace' | 'study';

/** What each approach rolls, when it has to. */
export const PLATE_CHECK: Record<PlateAct, { skill: string; tags: string[] }> = {
  step: { skill: 'Acrobatics', tags: ['agility'] },
  brace: { skill: 'Athletics', tags: ['might'] },
  study: { skill: 'Perception', tags: ['perception'] },
};

/** One thing a hero did on a puzzle board. Shared by every board room. */
export interface BoardEvent<Act extends string = string> {
  /** Counts up, so the UI can tell a new event from a re-render. */
  n: number;
  who: string;
  act: Act;
  square: number;
  /** Squares walked, start included, ending on `square` (or beside it, to study). */
  path: number[];
  /** Whoever else moved because of it, once the die was down. */
  others?: Array<{ id: string; path: number[] }>;
  roll?: { skill: string; natural: number; total: number; dc: number; success: boolean };
  /** Percent of maximum hit points spikes or darts take, before the caller applies it. */
  hurtPct: number;
  damage: number;
  crossed: boolean;
  text: string;
}
export type FloorEvent = BoardEvent<PlateAct>;

export interface PressureFloor {
  seed: string;
  traps: ReadonlySet<number>;
  plates: PlateState[];
  /** Square each hero stands on. */
  at: Record<string, number>;
  /** Heroes keeping a plate down: they can do nothing else. */
  holding: string[];
  /** Plates already studied: one look each. */
  studied: number[];
  danger: number;
  last?: FloorEvent;
}

export interface BoardHero<Act extends string = string> {
  name: string;
  square: number;
  hp: number;
  maxHp: number;
  down: boolean;
  /** Done their part: keeping a plate down, or over the bridge. */
  holding: boolean;
  /** Chance in percent of making each roll, if it comes to one. */
  odds: Record<Act, number>;
  /** Hit points the spikes would take now, and a dart. */
  spikes: number;
  dart: number;
}
export type FloorHeroView = BoardHero<PlateAct>;

export interface FloorView {
  width: number;
  height: number;
  plates: Array<{ state: PlateState; traps?: number }>;
  heroes: FloorHeroView[];
  /** Plates somebody could try next. */
  reach: number[];
  studied: number[];
  danger: number;
  last?: FloorEvent;
}

const { WIDTH: W, HEIGHT: H } = TUNING.PUZZLE.FLOOR;

export function neighbours(i: number): number[] {
  const [x, y] = [i % W, Math.floor(i / W)];
  const out: number[] = [];
  for (let ny = Math.max(0, y - 1); ny <= Math.min(H - 1, y + 1); ny++)
    for (let nx = Math.max(0, x - 1); nx <= Math.min(W - 1, x + 1); nx++)
      if (nx !== x || ny !== y) out.push(ny * W + nx);
  return out;
}

const bears = (s: PlateState) => s === 'open' || s === 'held';
const untried = (s: PlateState) => s === 'hidden' || s === 'safe' || s === 'trap';
const column = (i: number) => i % W;

/** Every square reached from `from` through squares that pass `ok`, with the square before it. */
function flood(from: number[], ok: (i: number) => boolean): Map<number, number | null> {
  const seen = new Map<number, number | null>(from.map((i) => [i, null]));
  for (const i of seen.keys())
    for (const n of neighbours(i)) if (!seen.has(n) && ok(n)) seen.set(n, i);
  return seen;
}

/** Whether trap-free, unbroken plates still lead from `from` to the far ledge. */
const hasRoute = (from: number[], traps: ReadonlySet<number>, plates: PlateState[]) =>
  [...flood(from, (i) => !traps.has(i) && plates[i] !== 'broken').keys()].some(
    (i) => column(i) === W - 1,
  );

const ledge = Array.from({ length: H }, (_, y) => y * W);

export function buildFloor(seed: string, act: Act, heroes: string[]): PressureFloor {
  const rng = new Seed(seed);
  const inner = Array.from({ length: W * H }, (_, i) => i).filter(
    (i) => column(i) > 0 && column(i) < W - 1,
  );
  const plates = Array.from({ length: W * H }, (_, i): PlateState =>
    column(i) === 0 || column(i) === W - 1 ? 'open' : 'hidden',
  );
  for (;;) {
    const traps = new Set(rng.shuffle([...inner]).slice(0, TUNING.PUZZLE.FLOOR.TRAPS[act]));
    if (!hasRoute(ledge, traps, plates) || !firstStepIsKnowable(traps)) continue;
    const at = Object.fromEntries(heroes.map((name, k) => [name, (k % H) * W]));
    return { seed, traps, plates: [...plates], at, holding: [], studied: [], danger: 0 };
  }
}

/** Some first plate must be provably safe: safe in every layout that fits the ledge's numbers. */
function firstStepIsKnowable(traps: ReadonlySet<number>): boolean {
  const mine = ledge.map((i) => trapsNear(traps, i)).join();
  let safe = (1 << H) - 1;
  for (let mask = 0; mask < 1 << H; mask++) {
    const guess = new Set(ledge.filter((_, y) => mask & (1 << y)).map((i) => i + 1));
    if (ledge.map((i) => trapsNear(guess, i)).join() === mine) safe &= ~mask;
  }
  return safe !== 0;
}

const trapsNear = (traps: ReadonlySet<number>, i: number) =>
  neighbours(i).filter((n) => traps.has(n)).length;

/** The walk from where `who` stands to beside `square`, then onto it. Null when out of reach. */
function pathTo(f: PressureFloor, who: string, square: number): number[] | null {
  const from = flood([f.at[who]], (i) => bears(f.plates[i]));
  const near = [...from.keys()].filter((i) => neighbours(i).includes(square)); // nearest first
  const taken = Object.keys(f.at)
    .filter((n) => n !== who)
    .map((n) => f.at[n]);
  const beside = near.find((i) => !taken.includes(i)) ?? near[0];
  if (beside == null) return null;
  const path = [square];
  for (let i: number | null = beside; i != null; i = from.get(i) ?? null) path.unshift(i);
  return path;
}

/** Plates next to anywhere the party can walk. */
export function reachOf(f: PressureFloor): number[] {
  const ground = [...flood(ledge, (i) => bears(f.plates[i])).keys()];
  return [...new Set(ground.flatMap(neighbours))].filter((i) => untried(f.plates[i]));
}

/** Why `who` may not do this, or null when they may. `free` is everyone up and not holding. */
export function refusal(
  f: PressureFloor,
  who: string,
  act: PlateAct,
  square: number,
  free: string[],
): string | null {
  if (!free.includes(who)) return `${who} cannot act`;
  if (!reachOf(f).includes(square)) return 'that plate is out of reach';
  if (act === 'study' && f.plates[square] !== 'hidden') return 'that plate is already known';
  if (act === 'study' && f.studied.includes(square)) return 'nothing more to learn from that plate';
  if (act === 'brace' && free.length < 2) return 'nobody would be left to cross';
  return null;
}

export const spikePct = (danger: number) =>
  TUNING.PUZZLE.FLOOR.SPIKE_PCT + danger * TUNING.PUZZLE.FLOOR.DANGER_PCT;

/** What the walls do to whoever fumbles a look. */
export const dartPct = TUNING.PUZZLE.FLOOR.DANGER_PCT;

/** Do it, changing `f`. `check` rolls a skill for `who`; it is called only when a roll is owed. */
export function tryPlate(
  f: PressureFloor,
  who: string,
  act: PlateAct,
  square: number,
  check: () => CheckResultView,
): FloorEvent {
  const path = pathTo(f, who, square)!;
  const trap = f.traps.has(square);
  const event: FloorEvent = {
    n: (f.last?.n ?? 0) + 1,
    who,
    act,
    square,
    path: act === 'study' ? path.slice(0, -1) : path,
    hurtPct: 0,
    damage: 0,
    crossed: false,
    text: '',
  };
  f.last = event;

  const settle = (state: 'open' | 'held') => {
    f.plates[square] = state;
    f.at[who] = square;
    if (column(square) !== W - 2) return;
    event.crossed = true;
    for (const [k, name] of Object.keys(f.at).entries()) f.at[name] = (k % H) * W + W - 1;
  };
  if (act !== 'study' && !trap) {
    settle('open');
    event.text = event.crossed
      ? `${who} finds the last plate solid. The party crosses.`
      : `${who} puts weight on the plate. It holds.`;
    return event;
  }

  const roll = check();
  const natural = roll.roll.chosen;
  const success = natural === 20 || (roll.success && natural !== 1);
  event.roll = {
    skill: PLATE_CHECK[act].skill,
    natural,
    total: roll.roll.total,
    dc: roll.dc,
    success,
  };
  const reveal = (i: number) => {
    if (f.plates[i] === 'hidden') f.plates[i] = f.traps.has(i) ? 'trap' : 'safe';
  };

  if (act === 'study') {
    f.at[who] = path[path.length - 2];
    f.studied.push(square);
    if (!success) {
      const slips = natural === 1 ? 2 : 1;
      event.hurtPct = dartPct * slips;
      f.danger += slips;
      event.text =
        natural === 1
          ? `${who} leans on the wrong stone. Darts, and gears turning over hard under the whole floor.`
          : `${who} learns nothing. A dart finds them, and something below winds tighter.`;
      return event;
    }
    reveal(square);
    if (natural === 20) neighbours(square).forEach(reveal);
    event.text =
      natural === 20
        ? `${who} reads the seams: that plate, and every one around it.`
        : `${who} studies the seams. ${trap ? 'It is a trap.' : 'It is solid.'}`;
    return event;
  }

  if (success && act === 'brace') {
    settle('held');
    if (natural !== 20) f.holding.push(who);
    event.text = event.crossed
      ? `${who} pins the last plate. The party crosses.`
      : natural === 20
        ? `${who} wedges the plate down for good and walks free of it.`
        : `${who} pins the plate and holds it. The others can cross.`;
    return event;
  }

  f.plates[square] = 'sprung';
  if (success) {
    event.text = `Spikes. ${who} is already clear.`;
    if (natural === 20) {
      for (let y = 0; y < H; y++) reveal(y * W + column(square) + 1);
      event.text = `Spikes. ${who} is already clear, and saw the whole next row jump.`;
    }
    return event;
  }

  event.hurtPct = spikePct(f.danger);
  event.text = `The spikes catch ${who}. The floor around them gives way.`;
  f.danger += 1;
  if (natural === 1) {
    f.danger += 1;
    for (const i of neighbours(square))
      if (f.traps.has(i) && untried(f.plates[i])) f.plates[i] = 'sprung';
    event.text = `The spikes catch ${who}, and every trap beside them goes off too.`;
  }
  // Sound plates fall, never the last way across.
  const near = neighbours(square).filter((i) => untried(f.plates[i]) && !f.traps.has(i));
  let left = TUNING.PUZZLE.FLOOR.FALL;
  for (const i of new Seed(`${f.seed}:fall:${event.n}`).shuffle(near)) {
    if (!left) break;
    const was = f.plates[i];
    f.plates[i] = 'broken';
    if (hasRoute(ledge, f.traps, f.plates)) left--;
    else f.plates[i] = was;
  }
  return event;
}

/** Whether the party got far enough for the door to give something up. */
export const halfway = (f: PressureFloor) =>
  f.plates.some((s, i) => bears(s) && column(i) >= W / 2 && column(i) < W - 1);

export function floorView(f: PressureFloor, heroes: FloorHeroView[]): FloorView {
  return {
    width: W,
    height: H,
    plates: f.plates.map((state, i) =>
      bears(state) ? { state, traps: trapsNear(f.traps, i) } : { state },
    ),
    heroes,
    reach: reachOf(f),
    studied: [...f.studied],
    danger: f.danger,
    last: f.last && { ...f.last },
  };
}
