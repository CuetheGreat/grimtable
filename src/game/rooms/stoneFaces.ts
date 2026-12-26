/**
 * The Riddle Door (docs/core-gameplay-design.md §6.12): six stone faces, one of which keeps the
 * door. So many of them lie, always, and the rest never do. What they say is enough to work out
 * the keeper, once they have all spoken; naming the right one takes no roll at all.
 *
 * Pure rules. The caller supplies the dice and takes the hit points; `facesView` is what the UI
 * sees, and never says who the keeper is or who lies.
 *
 * @module game/rooms/stoneFaces
 */

import { TUNING } from '../config/tuning';
import { Seed } from '../rng/seed';
import type { Act } from './events';
import { dartPct, spikePct, type BoardEvent, type BoardHero } from './pressureFloor';
import type { CheckResultView } from './skillCheck';

export type FaceAct = 'name' | 'ask' | 'read';

/** What each approach rolls, when it has to. */
export const FACE_CHECK: Record<FaceAct, { skill: string; tags: string[] }> = {
  name: { skill: 'Athletics', tags: ['might'] },
  ask: { skill: 'Persuasion', tags: ['social'] },
  read: { skill: 'Insight', tags: ['perception', 'lore'] },
};

export const FACES = ['Owl', 'Fox', 'Stag', 'Bear', 'Raven', 'Wolf'];
const N = FACES.length;
const W = 9;
const all = FACES.map((_, f) => f);
export const faceAt = (square: number) => (square % W === 0 ? square / W : -1);

export type Claim =
  | { kind: 'keeper'; of: number; is: boolean }
  | { kind: 'liar'; of: number; is: boolean }
  | { kind: 'either'; of: number; or: number }
  | { kind: 'side'; above: boolean };

/** How things might stand: who keeps the door, and who lies. */
export interface World {
  keeper: number;
  liars: number[];
}

export interface StoneFaces extends World {
  claims: Claim[];
  spoken: boolean[];
  /** Faces known to lie, or not to. */
  known: Array<'true' | 'false' | null>;
  /** Faces named, wrongly. */
  wrong: number[];
  asked: number[];
  studied: number[];
  at: Record<string, number>;
  /** Goes up with every wrong name. */
  danger: number;
  open: boolean;
  last?: BoardEvent<FaceAct>;
}

export interface FaceView {
  square: number;
  name: string;
  /** What it says, once it has spoken. */
  words: string | null;
  known: 'true' | 'false' | null;
  wrong: boolean;
  asked: boolean;
  studied: boolean;
}
export interface FacesView {
  width: number;
  height: number;
  faces: FaceView[];
  /** How many of them lie. */
  liars: number;
  /** The face that kept the door, once it is open. */
  keeper: number | null;
  open: boolean;
  heroes: BoardHero<FaceAct>[];
  reach: number[];
  danger: number;
  last?: StoneFaces['last'];
}

export function say(c: Claim, self: number): string {
  const the = (f: number) => `the ${FACES[f]}`;
  const text =
    c.kind === 'side'
      ? `the keeper is ${c.above ? 'above' : 'below'} me`
      : c.kind === 'either'
        ? `it is ${the(c.of)} or ${the(c.or)}`
        : c.kind === 'liar'
          ? `${the(c.of)} ${c.is ? 'lies' : 'speaks true'}`
          : c.of === self
            ? `I ${c.is ? 'keep' : 'do not keep'} the door`
            : `${the(c.of)} ${c.is ? 'keeps' : 'does not keep'} the door`;
  return `${text[0].toUpperCase()}${text.slice(1)}.`;
}

export const holds = (c: Claim, self: number, w: World): boolean =>
  c.kind === 'side'
    ? c.above
      ? w.keeper < self
      : w.keeper > self
    : c.kind === 'either'
      ? w.keeper === c.of || w.keeper === c.or
      : c.kind === 'liar'
        ? w.liars.includes(c.of) === c.is
        : (w.keeper === c.of) === c.is;

const pick = (n: number, from: number[]): number[][] =>
  n === 0
    ? [[]]
    : from.flatMap((f, k) => pick(n - 1, from.slice(k + 1)).map((rest) => [f, ...rest]));

/** Every way things can stand, going by what has been said and learnt. */
export function worlds(
  s: Pick<StoneFaces, 'claims' | 'spoken' | 'known' | 'wrong'>,
  liars: number,
): World[] {
  return pick(liars, all).flatMap((set) =>
    all
      .map((keeper) => ({ keeper, liars: set }))
      .filter(
        (w) =>
          !s.wrong.includes(w.keeper) &&
          all.every((f) => {
            const lies = set.includes(f);
            if (s.known[f] && (s.known[f] === 'false') !== lies) return false;
            return !s.spoken[f] || holds(s.claims[f], f, w) !== lies;
          }),
      ),
  );
}
const keepers = (ws: World[]) => new Set(ws.map((w) => w.keeper)).size;

function anyClaim(rng: Seed, self: number): Claim {
  const others = rng.shuffle(all.filter((f) => f !== self));
  const is = rng.chance(0.5);
  switch (rng.nextInt(0, 4)) {
    case 0:
      return { kind: 'keeper', of: rng.choice(all), is };
    case 1:
      return {
        kind: 'either',
        of: Math.min(...others.slice(0, 2)),
        or: Math.max(...others.slice(0, 2)),
      };
    case 2:
      return { kind: 'side', above: self === 0 ? false : self === N - 1 ? true : is };
    default:
      return { kind: 'liar', of: others[0], is };
  }
}

export function buildFaces(seed: string, act: Act, heroes: string[]): StoneFaces {
  const rng = new Seed(seed);
  const { LIARS, SILENT, OPEN } = TUNING.PUZZLE.FACES;
  for (;;) {
    const truth: World = {
      keeper: rng.choice(all),
      liars: rng
        .shuffle([...all])
        .slice(0, LIARS[act])
        .sort(),
    };
    const claims = all.map((f) => {
      for (;;) {
        const c = anyClaim(rng, f);
        if (holds(c, f, truth) !== truth.liars.includes(f)) return c;
      }
    });
    const quiet = rng.shuffle([...all]).slice(0, SILENT[act]);
    const s: StoneFaces = {
      ...truth,
      claims,
      spoken: all.map((f) => !quiet.includes(f)),
      known: all.map(() => null),
      wrong: [],
      asked: [],
      studied: [],
      at: Object.fromEntries(heroes.map((n, k) => [n, ((k % N) + 1) * W - 1])),
      danger: 0,
      open: false,
    };
    const first = keepers(worlds(s, LIARS[act]));
    if (first < OPEN[0] || first > OPEN[1]) continue;
    // Said twice over is not worth asking for.
    if (new Set(claims.map((c, f) => say(c, f))).size < N) continue;
    if (keepers(worlds({ ...s, spoken: all.map(() => true) }, LIARS[act])) === 1) return s;
  }
}

/** Why `who` may not do this, or null when they may. */
export function faceRefusal(
  s: StoneFaces,
  who: string,
  act: FaceAct,
  square: number,
  free: string[],
): string | null {
  if (!free.includes(who)) return `${who} cannot act`;
  const f = faceAt(square);
  if (f < 0 || f >= N) return 'there is no face there';
  if (act === 'name') return s.wrong.includes(f) ? 'it has already said no' : null;
  if (act === 'ask') {
    if (s.spoken[f]) return 'it has said what it will say';
    return s.asked.includes(f) ? 'it will not be asked again' : null;
  }
  if (s.known[f]) return 'you already know if it lies';
  return s.studied.includes(f) ? 'nothing more to read in that face' : null;
}

/** Do it, changing `s`. `check` rolls a skill for `who`; it is called only when a roll is owed. */
export function tryFace(
  s: StoneFaces,
  who: string,
  act: FaceAct,
  square: number,
  check: () => CheckResultView,
): BoardEvent<FaceAct> {
  const f = faceAt(square);
  const event: BoardEvent<FaceAct> = {
    n: (s.last?.n ?? 0) + 1,
    who,
    act,
    square,
    path: [s.at[who]],
    hurtPct: 0,
    damage: 0,
    crossed: false,
    text: '',
  };
  s.last = event;
  const learn = (g: number) => (s.known[g] = s.liars.includes(g) ? 'false' : 'true');
  const nature = (g: number) => (s.liars.includes(g) ? 'It lies.' : 'It speaks true.');

  if (act === 'name' && f === s.keeper) {
    s.open = event.crossed = true;
    event.text = `${who} names the ${FACES[f]}. The stone smiles, and the door swings wide.`;
    return event;
  }

  const roll = check();
  const natural = roll.roll.chosen;
  const success = natural === 20 || (roll.success && natural !== 1);
  event.roll = {
    skill: FACE_CHECK[act].skill,
    natural,
    total: roll.roll.total,
    dc: roll.dc,
    success,
  };
  if (!success)
    event.hurtPct = (act === 'name' ? spikePct(s.danger) : dartPct) * (natural === 1 ? 2 : 1);

  if (act === 'name') {
    s.wrong.push(f);
    s.danger++;
    event.text = `"Not I," says the ${FACES[f]}, and the door roars. ${
      success ? `${who} stands against it.` : `The gale throws ${who} across the hall.`
    }`;
    const unsure = all.find((g) => !s.known[g] && s.spoken[g]);
    if (natural === 20 && unsure != null) {
      learn(unsure);
      event.text += ` The ${FACES[unsure]} winces. ${nature(unsure)}`;
    }
    return event;
  }
  if (act === 'ask') {
    s.asked.push(f);
    if (success) s.spoken[f] = true;
    if (natural === 20) learn(f);
    event.text = success
      ? `The ${FACES[f]} speaks. "${say(s.claims[f], f)}"${natural === 20 ? ` ${nature(f)}` : ''}`
      : `The ${FACES[f]} spits gravel at ${who} and will say nothing.`;
    return event;
  }
  s.studied.push(f);
  if (!success) {
    event.text = `${who} looks too long at the ${FACES[f]}, and it bites.`;
    return event;
  }
  learn(f);
  event.text = `${who} holds the ${FACES[f]}'s stone eye. ${nature(f)}`;
  if (natural === 20) {
    const beside = [f - 1, f + 1].filter((g) => g >= 0 && g < N);
    beside.forEach(learn);
    event.text += ' Its neighbours give themselves away too.';
  }
  return event;
}

/** Whether the party had it nearly worked out: two keepers left at most, by their own doing. */
export const halfAnswered = (s: StoneFaces) => !!s.last && keepers(worlds(s, s.liars.length)) <= 2;

export function facesView(s: StoneFaces, heroes: BoardHero<FaceAct>[]): FacesView {
  return {
    width: W,
    height: N,
    faces: all.map((f) => ({
      square: f * W,
      name: FACES[f],
      words: s.spoken[f] ? say(s.claims[f], f) : null,
      known: s.known[f],
      wrong: s.wrong.includes(f),
      asked: s.asked.includes(f),
      studied: s.studied.includes(f),
    })),
    liars: s.liars.length,
    keeper: s.open ? s.keeper : null,
    open: s.open,
    heroes,
    reach: all.map((f) => f * W),
    danger: s.danger,
    last: s.last && { ...s.last },
  };
}
