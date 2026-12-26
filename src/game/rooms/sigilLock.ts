/**
 * The Arcane Sigil Lock (docs/core-gameplay-design.md §6.8): rings set in the floor, one inside
 * the other, each with a sigil that has to come round to the gate. Turning one drags others with
 * it. A sigil at the gate burns, and moving a burning ring takes a roll, so the thinking is in
 * finding an order of turns that brings them all home while disturbing as few as possible.
 *
 * Pure rules. The caller supplies the dice and takes the hit points; `lockView` is what the UI
 * sees, and never says what an unread ring drags.
 *
 * @module game/rooms/sigilLock
 */

import { TUNING } from '../config/tuning';
import { Seed } from '../rng/seed';
import type { Act } from './events';
import { dartPct, spikePct, type BoardEvent, type BoardHero } from './pressureFloor';
import type { CheckResultView } from './skillCheck';

/** `right` is clockwise, seen from above. */
export type RingAct = 'right' | 'left' | 'hold' | 'study';

/** What each approach rolls, when it has to. */
export const RING_CHECK: Record<RingAct, { skill: string; tags: string[] }> = {
  right: { skill: 'Arcana', tags: ['arcana', 'lore'] },
  left: { skill: 'Arcana', tags: ['arcana', 'lore'] },
  hold: { skill: 'Athletics', tags: ['might'] },
  study: { skill: 'Perception', tags: ['perception'] },
};

/** Places a sigil can stand, clockwise from the gate. */
export const NOTCHES = 8;
const STEPS = [
  [0, -1],
  [1, -1],
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
] as const;

/** Another ring that comes along, the same way round (1) or the other (-1). */
export type Drag = [ring: number, way: 1 | -1];

export interface SigilLock {
  seed: string;
  /** Notch each ring's sigil stands at, innermost ring first. */
  rings: number[];
  drags: Drag[][];
  /** Rings whose drags have been seen. */
  known: boolean[];
  /** The ring somebody is holding still, until the next turn. */
  held: number | null;
  at: Record<string, number>;
  /** Rings already studied: one look each. */
  studied: number[];
  last?: BoardEvent<RingAct>;
}

export interface RingView {
  notch: number;
  /** The square its sigil stands on. */
  square: number;
  lit: boolean;
  held: boolean;
  studied: boolean;
  /** How many rings it drags, and which, once that is known. */
  count: number;
  drags: Drag[] | null;
}

export interface LockView {
  width: number;
  height: number;
  rings: RingView[];
  heroes: BoardHero<RingAct>[];
  reach: number[];
  danger: number;
  last?: SigilLock['last'];
}

const wrap = (n: number) => ((n % NOTCHES) + NOTCHES) % NOTCHES;
const sizeOf = (rings: number) => rings * 2 + 1;
const squareOf = (count: number, ring: number, notch: number) => {
  const [dx, dy] = STEPS[notch];
  return (count + dy * (ring + 1)) * sizeOf(count) + count + dx * (ring + 1);
};
export const ringAt = (l: SigilLock, square: number) =>
  l.rings.findIndex((notch, r) => squareOf(l.rings.length, r, notch) === square);

export const isOpen = (l: Pick<SigilLock, 'rings'>) => l.rings.every((n) => n === 0);

/** Every ring a turn moves, itself first. A held ring stays where it is. */
const moved = (drags: Drag[], ring: number, way: 1 | -1, held: number | null): Drag[] =>
  [[ring, way] as Drag, ...drags.map(([r, w]): Drag => [r, (w * way) as 1 | -1])].filter(
    ([r]) => r !== held,
  );

/**
 * For every way the rings can stand: the fewest rolls that open the lock from there, and the
 * fewest turns that do it for that many. Worked out backwards from the open lock.
 */
export function solveLock(drags: Drag[][]): { cost: Int16Array; key: (rings: number[]) => number } {
  const N = drags.length;
  const key = (rings: number[]) => rings.reduceRight((k, n) => k * NOTCHES + n, 0);
  /** Rolls first, turns second, in one number. */
  const cost = new Int16Array(NOTCHES ** N).fill(-1);
  const waiting: number[][] = [[0]];
  for (let c = 0; c < waiting.length; c++)
    for (const k of waiting[c] ?? []) {
      if (cost[k] >= 0) continue;
      cost[k] = c;
      const rings = drags.map((_, r) => Math.floor(k / NOTCHES ** r) % NOTCHES);
      drags.forEach((d, ring) => {
        for (const way of [1, -1] as const) {
          const before = [...rings];
          let burns = false;
          for (const [r, w] of moved(d, ring, way, null)) {
            before[r] = wrap(before[r] - w);
            burns ||= before[r] === 0;
          }
          const b = key(before);
          if (cost[b] < 0) (waiting[c + (burns ? ROLL : 1)] ??= []).push(b);
        }
      });
    }
  return { cost, key };
}
/** What a roll weighs against turns in `solveLock`: more than any way home has turns. */
export const ROLL = 100;

export function buildLock(seed: string, act: Act, heroes: string[]): SigilLock {
  const rng = new Seed(seed);
  const { RINGS: N, TURNS, UNREAD } = TUNING.PUZZLE.LOCK;
  for (;;) {
    const drags = Array.from({ length: N }, (_, ring): Drag[] =>
      rng
        .shuffle(Array.from({ length: N }, (_, r) => r).filter((r) => r !== ring))
        .slice(0, rng.nextInt(1, Math.min(2, N - 1)))
        .map((r) => [r, rng.chance(0.5) ? 1 : -1]),
    );
    const { cost } = solveLock(drags);
    if (cost.includes(-1)) continue; // some slip could leave it shut for good
    const starts: number[][] = [];
    cost.forEach((c, k) => {
      const rings = drags.map((_, r) => Math.floor(k / NOTCHES ** r) % NOTCHES);
      const turns = c % ROLL;
      if (Math.floor(c / ROLL) !== 1 || turns < TURNS[act][0] || turns > TURNS[act][1]) return;
      if (rings.includes(0)) starts.push(rings); // something burns from the first
    });
    if (!starts.length) continue;
    const unread = new Set(rng.shuffle(drags.map((_, r) => r)).slice(0, UNREAD[act]));
    const W = sizeOf(N);
    const corners = [W * (W - 1), W * W - 1, 0, W - 1];
    return {
      seed,
      rings: rng.choice(starts),
      drags,
      known: drags.map((_, r) => !unread.has(r)),
      held: null,
      at: Object.fromEntries(heroes.map((n, k) => [n, corners[k % corners.length]])),
      studied: [],
    };
  }
}

/** Why `who` may not do this, or null when they may. */
export function lockRefusal(
  l: SigilLock,
  who: string,
  act: RingAct,
  square: number,
  free: string[],
): string | null {
  if (!free.includes(who)) return `${who} cannot act`;
  const ring = ringAt(l, square);
  if (ring < 0) return 'there is no sigil there';
  if (act === 'study' && l.known[ring]) return 'what that ring drags is already known';
  if (act === 'study' && l.studied.includes(ring)) return 'nothing more to hear from that ring';
  if (act !== 'study' && l.held === ring) return 'that ring is being held';
  if (act === 'hold' && l.held != null) return 'another ring is being held';
  return null;
}

export const RING_NAMES = ['inner ring', 'middle ring', 'outer ring'];

/** Do it, changing `l`. `check` rolls a skill for `who`; it is called only when a roll is owed. */
export function tryRing(
  l: SigilLock,
  who: string,
  act: RingAct,
  square: number,
  check: () => CheckResultView,
): BoardEvent<RingAct> {
  const ring = ringAt(l, square);
  const N = l.rings.length;
  const name = RING_NAMES[ring];
  const event: BoardEvent<RingAct> = {
    n: (l.last?.n ?? 0) + 1,
    who,
    act,
    square,
    path: [l.at[who]],
    hurtPct: 0,
    damage: 0,
    crossed: false,
    text: '',
  };
  l.last = event;
  const turning = act === 'right' || act === 'left';
  const moves = turning ? moved(l.drags[ring], ring, act === 'right' ? 1 : -1, l.held) : [];
  const disturbed = moves.filter(([r]) => l.rings[r] === 0).length;
  const turn = () => {
    for (const [r, w] of moves) l.rings[r] = wrap(l.rings[r] + w);
    l.known[ring] = true; // everybody saw what came with it
    l.held = null;
  };
  const settle = () => {
    if (!isOpen(l)) return event;
    event.crossed = true;
    event.text += ' Every sigil burns at the gate, and the seal comes apart.';
    const W = sizeOf(N);
    const top = [0, W - 1, W, 2 * W - 1]; // either side of the gate, clear of the rings
    for (const [k, n] of Object.keys(l.at).entries()) l.at[n] = top[k % top.length];
    return event;
  };

  if (turning && !disturbed) {
    turn();
    const lit = moves.filter(([r]) => l.rings[r] === 0).length;
    event.text = `${who} turns the ${name}.${
      lit > 1 ? ' Sigils catch at the gate.' : lit ? ' A sigil catches at the gate.' : ''
    }`;
    return settle();
  }

  const roll = check();
  const natural = roll.roll.chosen;
  const success = natural === 20 || (roll.success && natural !== 1);
  event.roll = {
    skill: RING_CHECK[act].skill,
    natural,
    total: roll.roll.total,
    dc: roll.dc,
    success,
  };
  if (turning) turn(); // it turns either way; the roll is for what the fire does about it
  if (act === 'study') l.studied.push(ring);

  if (success) {
    if (act === 'hold') l.held = ring;
    if (act === 'study') l.known[ring] = true;
    event.text = turning
      ? `${who} talks the fire down, and the ${name} turns.`
      : act === 'hold'
        ? `${who} sets their weight against the ${name}. It will not move on the next turn.`
        : `${who} hears what grinds along with the ${name}.`;
    if (natural === 20) {
      l.known.fill(true);
      event.text += ' For a moment the whole lock lies plain.';
    }
    return settle();
  }

  event.hurtPct = turning ? spikePct(0) : dartPct * (natural === 1 ? 2 : 1);
  if (!turning) {
    event.text = `The ${name} kicks, and ${who} pays for touching it.`;
    return event;
  }
  event.text = `The fire lashes ${who}, but the ${name} turns.`;
  if (natural === 1) {
    // The lock kicks back: a ring that had nothing to do with it slips a notch.
    const rng = new Seed(`${l.seed}:slip:${event.n}`);
    const others = l.rings.map((_, r) => r).filter((r) => !moves.some(([m]) => m === r));
    if (others.length) {
      const r = rng.choice(others);
      l.rings[r] = wrap(l.rings[r] + (rng.chance(0.5) ? 1 : -1));
      event.text += ` It kicks, and the ${RING_NAMES[r]} slips a notch.`;
    }
  }
  return settle();
}

/** Whether enough burns for the door to give something up. */
export const halfOpen = (l: SigilLock) =>
  l.rings.filter((n) => n === 0).length >= l.rings.length / 2;

export function lockView(l: SigilLock, heroes: BoardHero<RingAct>[]): LockView {
  const N = l.rings.length;
  const rings = l.rings.map((notch, r): RingView => ({
    notch,
    square: squareOf(N, r, notch),
    lit: notch === 0,
    held: l.held === r,
    studied: l.studied.includes(r),
    count: l.drags[r].length,
    drags: l.known[r] ? l.drags[r].map(([o, w]) => [o, w]) : null,
  }));
  return {
    width: sizeOf(N),
    height: sizeOf(N),
    rings,
    heroes,
    reach: rings.map((r) => r.square),
    danger: 0,
    last: l.last && { ...l.last },
  };
}

/** What turning a ring would move, as far as anyone knows. */
export const seemingTurn = (v: LockView, ring: number, way: 1 | -1): Drag[] => {
  const held = v.rings.findIndex((r) => r.held);
  return moved(v.rings[ring].drags ?? [], ring, way, held < 0 ? null : held);
};
/** Whether it takes a roll: yes, no, or not knowable yet. */
export function wouldBurn(v: LockView, ring: number, way: 1 | -1): 'yes' | 'no' | 'maybe' {
  if (seemingTurn(v, ring, way).some(([r]) => v.rings[r].lit)) return 'yes';
  const { drags, count } = v.rings[ring];
  if (drags || !v.rings.some((r, i) => i !== ring && r.lit && !r.held)) return 'no';
  return count === v.rings.length - 1 ? 'yes' : 'maybe'; // it drags every other ring
}
