/**
 * The Hall of Mirrors (docs/core-gameplay-design.md §6.6): light crosses the hall from a lamp and
 * has to be turned, mirror by mirror, into an eye on the far wall. Turning a mirror in the dark
 * costs nothing. Turning one the light is on takes a roll, or it burns, so the thinking is in
 * setting the dark ones first. Some glass is false and bends light the other way from how it
 * leans; each row says how many of its own are still unfound, and light shows the truth.
 *
 * Pure rules. The caller supplies the dice and takes the hit points; `hallView` is what the UI
 * sees, and never says which unlit mirrors are false.
 *
 * @module game/rooms/mirrorHall
 */

import { TUNING } from '../config/tuning';
import { Seed } from '../rng/seed';
import type { Act } from './events';
import { dartPct, spikePct, type BoardEvent, type BoardHero } from './pressureFloor';
import type { CheckResultView } from './skillCheck';

export type MirrorAct = 'turn' | 'smash' | 'study';
/** Which way a mirror leans, seen from above: `/` or `\`. */
export type Lean = '/' | '\\';

/** What each approach rolls, when it has to. */
export const MIRROR_CHECK: Record<MirrorAct, { skill: string; tags: string[] }> = {
  turn: { skill: 'Sleight of Hand', tags: ['agility'] },
  smash: { skill: 'Athletics', tags: ['might'] },
  study: { skill: 'Insight', tags: ['perception'] },
};

export interface Mirror {
  /** How it really bends light. False glass that is not yet `known` looks the other way round. */
  lean: Lean;
  false: boolean;
  known: boolean;
}

export interface MirrorHall {
  seed: string;
  /** The rows light comes in at and has to leave by. */
  lamp: number;
  eye: number;
  mirrors: Map<number, Mirror>;
  at: Record<string, number>;
  /** Mirrors already studied: one look each. */
  studied: number[];
  danger: number;
  last?: BoardEvent<MirrorAct> & { swung: number[] };
}

export interface MirrorView {
  square: number;
  /** How it looks, which for `unsure` glass may be a lie. */
  lean: Lean;
  state: 'unsure' | 'true' | 'false';
  lit: boolean;
}

export interface HallView {
  width: number;
  height: number;
  lamp: number;
  eye: number;
  mirrors: MirrorView[];
  /** The path of the light, wall to wall, and whether it ends in the eye. */
  light: Point[];
  open: boolean;
  /** Mirrors the light has no way through without. */
  needed: number[];
  /** Per row: false mirrors nobody has found yet, or null where nothing is left to wonder about. */
  unfound: Array<number | null>;
  heroes: BoardHero<MirrorAct>[];
  reach: number[];
  studied: number[];
  danger: number;
  last?: MirrorHall['last'];
}

/** A place on the board, in squares from its top left corner. */
export type Point = [x: number, y: number];

const { WIDTH: W, HEIGHT: H } = TUNING.PUZZLE.HALL;
const row = (i: number) => Math.floor(i / W);
const other = (l: Lean): Lean => (l === '/' ? '\\' : '/');

/** Follow the light through mirrors that bend it as `lean` says; undefined is empty floor. */
function trace(lamp: number, eye: number, lean: (i: number) => Lean | undefined) {
  const beam: number[] = [];
  let [x, y, dx, dy] = [0, lamp, 1, 0];
  const line: Point[] = [[0, lamp + 0.5]];
  while (x >= 0 && y >= 0 && x < W && y < H) {
    const i = y * W + x;
    beam.push(i);
    line.push([x + 0.5, y + 0.5]);
    const l = lean(i);
    if (l) [dx, dy] = l === '/' ? [-dy, -dx] : [dy, dx];
    x += dx;
    y += dy;
  }
  line.push([x + 0.5 - dx / 2, y + 0.5 - dy / 2]);
  return { beam, line, open: x === W && y === eye };
}
export const lightOf = (h: MirrorHall) => trace(h.lamp, h.eye, (i) => h.mirrors.get(i)?.lean);

/** Every way through: which way each mirror used has to bend the light. */
export function waysThrough(
  h: Pick<MirrorHall, 'lamp' | 'eye'>,
  glass: ReadonlySet<number>,
): Array<Map<number, Lean>> {
  const found: Array<Map<number, Lean>> = [];
  const walk = (set: Map<number, Lean>) => {
    let ask: number | null = null;
    const { open } = trace(h.lamp, h.eye, (i) => {
      if (ask != null || !glass.has(i)) return undefined;
      const l = set.get(i);
      if (!l) ask = i;
      return l;
    });
    if (ask != null) for (const l of ['/', '\\'] as const) walk(new Map(set).set(ask, l));
    else if (open) found.push(set);
  };
  walk(new Map());
  return found;
}

export function buildHall(seed: string, act: Act, heroes: string[]): MirrorHall {
  const rng = new Seed(seed);
  const inner = Array.from({ length: W * H }, (_, i) => i).filter(
    (i) => i % W > 0 && i % W < W - 1,
  );
  const { MIRRORS, FALSE, BENDS } = TUNING.PUZZLE.HALL;
  for (;;) {
    const [lamp, eye] = [rng.nextInt(0, H - 1), rng.nextInt(0, H - 1)];
    const spots = rng.shuffle([...inner]).slice(0, MIRRORS[act]);
    const ways = waysThrough({ lamp, eye }, new Set(spots));
    if (!ways.length || ways.some((w) => w.size < BENDS[act])) continue;
    const mirrors = new Map(
      spots.map((i, k): [number, Mirror] => [
        i,
        { lean: rng.chance(0.5) ? '/' : '\\', false: k < FALSE[act], known: false },
      ]),
    );
    const ledge = Array.from({ length: H }, (_, y) => y).filter((y) => y !== lamp);
    const at = Object.fromEntries(heroes.map((n, k) => [n, ledge[k % ledge.length] * W]));
    const h: MirrorHall = { seed, lamp, eye, mirrors, at, studied: [], danger: 0 };
    if (lightOf(h).open) continue;
    settle(h);
    // Some way through has to pass glass that is lying about itself, or the counts mean nothing.
    const lying = (i: number) => mirrors.get(i)!.false && !mirrors.get(i)!.known;
    if (!ways.some((w) => [...w.keys()].some(lying))) continue;
    return h;
  }
}

/** Light shows glass for what it is, and a row's count can leave nothing to wonder about. */
function settle(h: MirrorHall): void {
  for (const i of lightOf(h).beam) {
    const m = h.mirrors.get(i);
    if (m) m.known = true;
  }
  for (let y = 0; y < H; y++) {
    const dark = [...h.mirrors].filter(([i, m]) => row(i) === y && !m.known).map(([, m]) => m);
    if (dark.every((m) => m.false === dark[0].false)) for (const m of dark) m.known = true;
  }
}

export const isLit = (h: MirrorHall, i: number) => lightOf(h).beam.includes(i);

/** Why `who` may not do this, or null when they may. `free` is everyone still up. */
export function mirrorRefusal(
  h: MirrorHall,
  who: string,
  act: MirrorAct,
  square: number,
  free: string[],
): string | null {
  const m = h.mirrors.get(square);
  if (!free.includes(who)) return `${who} cannot act`;
  if (!m) return 'there is no mirror there';
  if (act === 'study' && m.known) return 'that mirror is already known';
  if (act === 'study' && h.studied.includes(square))
    return 'nothing more to learn from that mirror';
  if (act === 'smash' && !sparable(h, square)) return 'the light has no way through without it';
  return null;
}
const sparable = (h: MirrorHall, i: number) =>
  waysThrough(h, new Set([...h.mirrors.keys()].filter((k) => k !== i))).length > 0;

const around = (i: number) => {
  const [x, y] = [i % W, row(i)];
  return [-1, 0, 1].flatMap((dy) =>
    [-1, 0, 1].flatMap((dx) =>
      (dx || dy) && x + dx >= 0 && x + dx < W && y + dy >= 0 && y + dy < H
        ? [(y + dy) * W + x + dx]
        : [],
    ),
  );
};

/** The walk to a free square beside the mirror, out of the light when there is one. */
function walkTo(h: MirrorHall, who: string, square: number): number[] {
  const from = h.at[who];
  const taken = new Set(Object.entries(h.at).flatMap(([n, i]) => (n === who ? [] : [i])));
  const lit = new Set(lightOf(h).beam);
  const seen = new Map<number, number | null>([[from, null]]);
  for (const i of seen.keys())
    for (const n of around(i)) if (!seen.has(n) && !h.mirrors.has(n)) seen.set(n, i);
  const beside = [...seen.keys()].filter((i) => around(i).includes(square) && !taken.has(i));
  let end: number | null = beside.find((i) => !lit.has(i)) ?? beside[0] ?? from;
  const path: number[] = [];
  for (; end != null; end = seen.get(end) ?? null) path.unshift(end);
  return path;
}

/** Do it, changing `h`. `check` rolls a skill for `who`; it is called only when a roll is owed. */
export function tryMirror(
  h: MirrorHall,
  who: string,
  act: MirrorAct,
  square: number,
  check: () => CheckResultView,
): NonNullable<MirrorHall['last']> {
  const path = walkTo(h, who, square);
  const m = h.mirrors.get(square)!;
  const lit = isLit(h, square);
  const event: NonNullable<MirrorHall['last']> = {
    n: (h.last?.n ?? 0) + 1,
    who,
    act,
    square,
    path,
    hurtPct: 0,
    damage: 0,
    crossed: false,
    text: '',
    swung: [],
  };
  h.last = event;
  h.at[who] = path[path.length - 1];
  if (act === 'turn' && !lit) {
    m.lean = other(m.lean);
    event.text = `${who} turns the dark mirror. Nothing stirs.`;
    return event;
  }

  const roll = check();
  const natural = roll.roll.chosen;
  const success = natural === 20 || (roll.success && natural !== 1);
  event.roll = {
    skill: MIRROR_CHECK[act].skill,
    natural,
    total: roll.roll.total,
    dc: roll.dc,
    success,
  };
  const slips = natural === 1 ? 2 : 1;
  const showRow = () => h.mirrors.forEach((g, i) => (g.known ||= row(i) === row(square)));

  if (act === 'study') {
    h.studied.push(square);
    if (!success) {
      event.hurtPct = dartPct * slips;
      h.danger += slips;
      event.text = `${who} looks too long. The glass looks back, and the lamp burns hotter.`;
      return event;
    }
    m.known = true;
    event.text = `${who} holds the reflection's eye. ${m.false ? 'It lies.' : 'It is true glass.'}`;
  } else if (act === 'turn') {
    m.lean = other(m.lean); // it turns either way; the roll is for getting clear of the light
    event.text = `${who} swings the mirror and is clear before the light moves.`;
  } else if (success) {
    h.mirrors.delete(square);
    event.text = `${who} puts the mirror through. Light has the run of the floor there.`;
  }
  if (natural === 20) {
    showRow();
    event.text += ' The flash shows every mirror in the row for what it is.';
  }

  if (!success) {
    event.hurtPct = spikePct(h.danger);
    h.danger += slips;
    const beam = new Set(lightOf(h).beam);
    const dark = [...h.mirrors.keys()].filter((i) => !beam.has(i) && i !== square);
    event.swung = new Seed(`${h.seed}:swing:${event.n}`).shuffle(dark).slice(0, slips);
    for (const i of event.swung) {
      const g = h.mirrors.get(i)!;
      g.lean = other(g.lean);
    }
    const what = act === 'turn' ? `The light catches ${who}` : `The glass holds, and cuts ${who}`;
    event.text = `${what}. ${
      event.swung.length > 1
        ? 'Two dark mirrors swing round.'
        : event.swung.length
          ? 'A dark mirror swings round.'
          : ''
    }`.trim();
  }
  settle(h);
  if (lightOf(h).open) {
    event.crossed = true;
    event.text += ' Light fills the eye, and the door opens.';
    for (const [k, name] of Object.keys(h.at).entries()) h.at[name] = (k % H) * W + W - 1;
  }
  return event;
}

/** Whether the light got far enough for the door to give something up. */
export const halfLit = (h: MirrorHall) =>
  lightOf(h).beam.some((i) => h.mirrors.has(i) && i % W >= W / 2);

export function hallView(h: MirrorHall, heroes: BoardHero<MirrorAct>[]): HallView {
  const { beam, line, open } = lightOf(h);
  const mirrors = [...h.mirrors]
    .sort(([a], [b]) => a - b)
    .map(([square, m]): MirrorView => ({
      square,
      lean: m.false && !m.known ? other(m.lean) : m.lean,
      state: !m.known ? 'unsure' : m.false ? 'false' : 'true',
      lit: beam.includes(square),
    }));
  return {
    width: W,
    height: H,
    lamp: h.lamp,
    eye: h.eye,
    mirrors,
    light: line,
    open,
    needed: [...h.mirrors.keys()].filter((i) => !sparable(h, i)),
    unfound: Array.from({ length: H }, (_, y) => {
      const dark = [...h.mirrors].filter(([i, m]) => row(i) === y && !m.known);
      return dark.length ? dark.filter(([, m]) => m.false).length : null;
    }),
    heroes,
    reach: mirrors.map((m) => m.square),
    studied: [...h.studied],
    danger: h.danger,
    last: h.last && { ...h.last },
  };
}

/** Where the light would go with one mirror turned, taking all glass at its word. */
export const seemingLight = (v: HallView, turned: number): Point[] =>
  trace(v.lamp, v.eye, (i) => {
    const m = v.mirrors.find((k) => k.square === i);
    return m && (i === turned ? other(m.lean) : m.lean);
  }).line;
