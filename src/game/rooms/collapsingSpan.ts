/**
 * The Collapsing Span (docs/core-gameplay-design.md §6.7): a stone bridge that wears away under
 * the party, and everybody has to cross it. Every slab shows how much more weight it will bear and
 * nothing is hidden, so the thinking is in who goes, in what order and by which slabs. It will not
 * bear everyone: somebody has to cross slabs that no longer hold them, and that takes a roll.
 *
 * Pure rules. The caller supplies the dice and takes the hit points.
 *
 * @module game/rooms/collapsingSpan
 */

import { TUNING } from '../config/tuning';
import { Seed } from '../rng/seed';
import type { Act } from './events';
import { dartPct, spikePct, type BoardEvent, type BoardHero } from './pressureFloor';
import type { CheckResultView } from './skillCheck';

export type SpanAct = 'cross' | 'leap' | 'wedge';

/** What each approach rolls, when it has to. */
export const SPAN_CHECK: Record<SpanAct, { skill: string; tags: string[] }> = {
  cross: { skill: 'Acrobatics', tags: ['agility'] },
  leap: { skill: 'Athletics', tags: ['might'] },
  wedge: { skill: 'Investigation', tags: ['lore'] },
};

export interface CollapsingSpan {
  seed: string;
  /** Weight each slab will still bear; null once it has fallen. The banks bear anything. */
  bears: Array<number | null>;
  at: Record<string, number>;
  /** Heavy armour counts double. */
  weight: Record<string, number>;
  /** Slabs already wedged: one try each. */
  wedged: number[];
  last?: BoardEvent<SpanAct>;
}

export interface SpanHero extends BoardHero<SpanAct> {
  weight: number;
  /** Squares this hero can do something about: how they would get there, and what they could do. */
  ways: Record<number, { path: number[]; acts: SpanAct[]; free: boolean }>;
}

export interface SpanView {
  width: number;
  height: number;
  slabs: Array<{ state: 'bank' | 'slab' | 'fallen'; bears?: number; wedged: boolean }>;
  heroes: SpanHero[];
  reach: number[];
  danger: number;
  last?: CollapsingSpan['last'];
}

const { WIDTH: W, HEIGHT: H } = TUNING.PUZZLE.SPAN;
const column = (i: number) => i % W;
const row = (i: number) => Math.floor(i / W);
const isBank = (i: number) => column(i) === 0 || column(i) === W - 1;
const apart = (a: number, b: number) =>
  Math.max(Math.abs(column(a) - column(b)), Math.abs(row(a) - row(b)));
const squares = Array.from({ length: W * H }, (_, i) => i);
const beside = squares.map((i) => squares.filter((k) => apart(i, k) === 1));

export const isAcross = (s: CollapsingSpan, who: string) => column(s.at[who]) === W - 1;
const holds = (s: CollapsingSpan, i: number, weight: number) =>
  isBank(i) || (s.bears[i] ?? -1) >= weight;

/** Every square `who` can walk to and the square before it, by the shortest and then the soundest
 * way. `risk` prices slabs that would not hold them; without it they are not walked on. */
function walks(s: CollapsingSpan, who: string, risk = Infinity) {
  const w = s.weight[who];
  const cost = new Map([[s.at[who], 0]]);
  const prev = new Map<number, number>();
  const open = new Set([s.at[who]]);
  while (open.size) {
    const i = [...open].reduce((a, b) => (cost.get(b)! < cost.get(a)! ? b : a));
    open.delete(i);
    for (const n of beside[i]) {
      if (!isBank(n) && s.bears[n] == null) continue;
      const wear = isBank(n) ? 0 : 0.1 / (1 + s.bears[n]!);
      const c = cost.get(i)! + 1 + wear + (holds(s, n, w) ? 0 : risk);
      if (c >= (cost.get(n) ?? Infinity)) continue;
      cost.set(n, c);
      prev.set(n, i);
      open.add(n);
    }
  }
  const pathTo = (i: number) => {
    const path = [i];
    for (let p = prev.get(i); p != null; p = prev.get(p)) path.unshift(p);
    return path;
  };
  return { cost, pathTo };
}

/** Take the weight of a walk off the slabs it crosses. */
function wear(s: CollapsingSpan, path: number[], weight: number): void {
  for (const i of path.slice(1))
    if (!isBank(i) && s.bears[i] != null) s.bears[i] = Math.max(0, s.bears[i]! - weight);
}

/** What `who` could do about each square. `free` is everyone still on their feet and not across. */
export function waysOf(s: CollapsingSpan, who: string, free: string[]): SpanHero['ways'] {
  const { cost, pathTo } = walks(s, who);
  const taken = new Set(free.filter((n) => n !== who).map((n) => s.at[n]));
  // Those over already keep their places, as long as that leaves one.
  const over = new Set(Object.keys(s.at).flatMap((n) => (isAcross(s, n) ? [s.at[n]] : [])));
  if (over.size < H) over.forEach((i) => taken.add(i));
  const ways: SpanHero['ways'] = {};
  // Nobody stops where somebody is standing.
  const stand = [...cost.keys()].filter((i) => i === s.at[who] || isBank(i) || !taken.has(i));
  stand.sort((a, b) => cost.get(a)! - cost.get(b)!);
  for (const i of squares) {
    if (i === s.at[who]) continue;
    const walk = cost.has(i) && stand.includes(i);
    const near = stand.find((k) => k !== i && apart(k, i) === 1);
    const jump = stand.find((k) => apart(k, i) === 2);
    const acts: SpanAct[] = [];
    let path: number[] | null = null;
    if (s.bears[i] != null && !taken.has(i)) {
      if (walk) path = pathTo(i);
      else if (near != null) path = [...pathTo(near), i];
      if (path) acts.push('cross');
      if (!walk && jump != null && holds(s, i, s.weight[who])) {
        acts.push('leap');
        path ??= [...pathTo(jump), i];
      }
    }
    if (near != null && !isBank(i) && (s.bears[i] ?? 9) <= 1 && !s.wedged.includes(i)) {
      acts.push('wedge');
      path ??= [...pathTo(near), i];
    }
    if (path) ways[i] = { path, acts, free: walk };
  }
  return ways;
}

/** The walk for one approach: a wedge stops short of its slab, a leap starts two squares off. */
function pathFor(s: CollapsingSpan, who: string, act: SpanAct, square: number, free: string[]) {
  const way = waysOf(s, who, free)[square];
  if (act === 'cross') return way.path;
  const { cost, pathTo } = walks(s, who);
  const taken = free.filter((n) => n !== who).map((n) => s.at[n]);
  const from = [...cost.keys()]
    .filter((i) => i !== square && apart(i, square) === (act === 'leap' ? 2 : 1))
    .filter((i) => isBank(i) || !taken.includes(i))
    .sort((a, b) => cost.get(a)! - cost.get(b)!)[0];
  return act === 'leap' ? [...pathTo(from), square] : pathTo(from);
}

/** Send everybody over one at a time by the fewest slabs that will not hold them, in the best
 * order there is. `rolls` is how many such slabs that comes to. */
export function planCrossing(
  s: CollapsingSpan,
  heroes: string[],
): { rolls: number; first: string } {
  let best = { rolls: Infinity, first: heroes[0] };
  const go = (now: CollapsingSpan, left: string[], rolls: number, first?: string) => {
    if (rolls >= best.rolls) return;
    if (!left.length) {
      best = { rolls, first: first! };
      return;
    }
    const tried = new Set<string>();
    for (const who of left) {
      // On the near bank, heroes who weigh the same are the same to the bridge.
      const like = isBank(s.at[who]) ? String(s.weight[who]) : who;
      if (tried.has(like)) continue;
      tried.add(like);
      const next = { ...now, bears: [...now.bears] };
      const path = bestWay(next, who);
      const risky = path.slice(1).filter((i) => !holds(next, i, s.weight[who])).length;
      wear(next, path, s.weight[who]);
      go(
        next,
        left.filter((n) => n !== who),
        rolls + risky,
        first ?? who,
      );
    }
  };
  go(s, heroes, 0);
  return best;
}

/** The way across with the fewest slabs that would not hold `who`. */
export function bestWay(s: CollapsingSpan, who: string): number[] {
  const { cost, pathTo } = walks(s, who, 100);
  const far = [...cost.keys()].filter((i) => column(i) === W - 1);
  return pathTo(far.reduce((a, b) => (cost.get(b)! < cost.get(a)! ? b : a)));
}

/** Whether slabs still lead from `from` to the far bank. */
function leadsOver(s: CollapsingSpan, from: number): boolean {
  const seen = new Set([from]);
  for (const i of seen) for (const n of beside[i]) if (s.bears[n] != null) seen.add(n);
  return [...seen].some((i) => column(i) === W - 1);
}

export function buildSpan(seed: string, act: Act, weight: Record<string, number>): CollapsingSpan {
  const rng = new Seed(seed);
  const { GONE, ROLLS } = TUNING.PUZZLE.SPAN;
  const heroes = Object.keys(weight);
  const at = Object.fromEntries(heroes.map((name, k) => [name, (k % H) * W]));
  // The heavier the party, the more the bridge has to have in it.
  const load = heroes.reduce((n, h) => n + weight[h], 0) / H;
  for (;;) {
    const gone = new Set(rng.shuffle(squares.filter((i) => !isBank(i))).slice(0, GONE[act]));
    const bears = squares.map((i) =>
      isBank(i) ? 0 : gone.has(i) ? null : rng.nextInt(0, Math.ceil(load) + 1),
    );
    const s: CollapsingSpan = { seed, bears, at, weight, wedged: [] };
    if (!leadsOver(s, 0) || planCrossing(s, heroes).rolls !== ROLLS[act]) continue;
    return s;
  }
}

/** Why `who` may not do this, or null when they may. */
export function spanRefusal(
  s: CollapsingSpan,
  who: string,
  act: SpanAct,
  square: number,
  free: string[],
): string | null {
  if (!free.includes(who)) return `${who} cannot act`;
  if (!waysOf(s, who, free)[square]?.acts.includes(act)) return 'that cannot be done from here';
  return null;
}

/** Do it, changing `s`. `check` rolls a skill for `who`; it is called only when a roll is owed. */
export function trySpan(
  s: CollapsingSpan,
  who: string,
  act: SpanAct,
  square: number,
  free: string[],
  check: () => CheckResultView,
): BoardEvent<SpanAct> {
  const way = waysOf(s, who, free)[square];
  const path = pathFor(s, who, act, square, free);
  const w = s.weight[who];
  const event: BoardEvent<SpanAct> = {
    n: (s.last?.n ?? 0) + 1,
    who,
    act,
    square,
    path,
    hurtPct: 0,
    damage: 0,
    crossed: false,
    text: '',
  };
  s.last = event;
  const arrive = () => {
    s.at[who] = square;
    if (free.some((n) => !isAcross(s, n))) return;
    event.crossed = true;
    event.text += ' Everyone is over.';
    for (const n of Object.keys(s.at)) if (!isAcross(s, n)) s.at[n] = row(s.at[n]) * W + W - 1;
  };

  if (act === 'cross' && way.free) {
    wear(s, path, w);
    event.text =
      column(square) === W - 1
        ? `${who} reaches the far bank.`
        : s.bears[square] === 0
          ? `${who} crosses. The slab cracks through under them.`
          : `${who} crosses. The stone holds.`;
    arrive();
    return event;
  }

  const start = act === 'wedge' ? path[path.length - 1] : path[path.length - 2];
  wear(s, act === 'wedge' ? path : path.slice(0, -1), w);
  s.at[who] = start;
  const roll = check();
  const natural = roll.roll.chosen;
  const success = natural === 20 || (roll.success && natural !== 1);
  event.roll = {
    skill: SPAN_CHECK[act].skill,
    natural,
    total: roll.roll.total,
    dc: roll.dc,
    success,
  };
  const slips = natural === 1 ? 2 : 1;
  const shift = (i: number, by: number) => {
    if (!isBank(i) && s.bears[i] != null) s.bears[i] = Math.max(0, s.bears[i]! + by);
  };

  if (act === 'wedge') {
    s.wedged.push(square);
    if (success) {
      shift(square, TUNING.PUZZLE.SPAN.WEDGE);
      if (natural === 20) beside[square].forEach((i) => shift(i, 1));
      event.text =
        natural === 20
          ? `${who} finds the keystone. The whole stretch settles.`
          : `${who} jams the joint tight. The slab will bear more.`;
      return event;
    }
    event.hurtPct = dartPct * slips;
    event.text = `The joint slips and takes ${who}'s fingers with it. The bridge groans.`;
    return event;
  }

  if (success) {
    if (natural === 20) {
      if (act === 'cross') s.bears[square] = 1;
      event.text = `${who} lands light as ash. The slab is no worse for it.`;
    } else {
      wear(s, [start, square], w);
      event.text =
        act === 'leap'
          ? `${who} clears the gap and lands standing.`
          : `${who} is over it before it can go.`;
    }
    arrive();
    return event;
  }

  // A failure costs blood and stone, not ground: they cling on where they were going. Falls do
  // not get worse, because the bridge does.
  event.hurtPct = spikePct(0);
  wear(s, [start, square], 9);
  s.at[who] = square;
  const stood = new Set(Object.values(s.at));
  const near = beside[square].filter((i) => !isBank(i) && s.bears[i] != null && !stood.has(i));
  let fell = 0;
  for (const i of new Seed(`${s.seed}:shock:${event.n}`)
    .shuffle(near)
    .slice(0, TUNING.PUZZLE.SPAN.SHOCK * slips)) {
    const was = s.bears[i]!;
    s.bears[i] = was ? was - 1 : null;
    // Never the last way over for anybody.
    if (!was && Object.values(s.at).some((k) => !leadsOver(s, k))) s.bears[i] = 0;
    else if (!was) fell++;
  }
  const what =
    act === 'leap' ? `${who} lands short and hits the edge` : `The slab tips and slams ${who} down`;
  event.text = `${what}. They cling on. ${
    fell > 1
      ? 'Stone falls away beside them.'
      : fell
        ? 'A slab beside them drops into the dark.'
        : 'Cracks run out through the stone.'
  }`;
  arrive();
  return event;
}

/** Whether anybody got over, so that the far side gives something up. */
export const someAcross = (s: CollapsingSpan) => Object.keys(s.at).some((n) => isAcross(s, n));

export function spanView(s: CollapsingSpan, heroes: BoardHero<SpanAct>[]): SpanView {
  const free = heroes.filter((h) => !h.down && !h.holding).map((h) => h.name);
  const all = heroes.map((h): SpanHero => ({
    ...h,
    weight: s.weight[h.name],
    ways: free.includes(h.name) ? waysOf(s, h.name, free) : {},
  }));
  return {
    width: W,
    height: H,
    slabs: s.bears.map((bears, i) =>
      isBank(i)
        ? { state: 'bank', wedged: false }
        : bears == null
          ? { state: 'fallen', wedged: false }
          : { state: 'slab', bears, wedged: s.wedged.includes(i) },
    ),
    heroes: all,
    reach: [...new Set(all.flatMap((h) => Object.keys(h.ways).map(Number)))],
    danger: 0,
    last: s.last && { ...s.last },
  };
}
