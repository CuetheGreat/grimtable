/**
 * The Cursed Tome (docs/core-gameplay-design.md §6.11): a page of runes, each to be read once, in
 * one line that never breaks. Reading on is free. Lifting the quill to start again elsewhere takes
 * a roll, and no page can be read without doing it at least once, so the thinking is in where the
 * line goes. The curse shakes whoever it bites: somebody else has to face it next.
 *
 * Pure rules. The caller supplies the dice and takes the hit points. Nothing here is hidden.
 *
 * @module game/rooms/cursedTome
 */

import { TUNING } from '../config/tuning';
import { Seed } from '../rng/seed';
import type { Act } from './events';
import { dartPct, spikePct, type BoardEvent, type BoardHero } from './pressureFloor';
import type { CheckResultView } from './skillCheck';

export type TomeAct = 'trace' | 'leap' | 'scrape' | 'unsay';
export const TOME_ACTS: TomeAct[] = ['trace', 'leap', 'scrape', 'unsay'];

/** What each approach rolls. Reading on never does. */
export const TOME_CHECK: Record<'leap' | 'scrape' | 'unsay', { skill: string; tags: string[] }> = {
  leap: { skill: 'Arcana', tags: ['arcana', 'lore'] },
  scrape: { skill: 'Religion', tags: ['lore'] },
  unsay: { skill: 'Persuasion', tags: ['social'] },
};

/**
 * rune: still to be read. read: on the line. blot: cannot be crossed. clean: a blot scraped away,
 * which the line may cross as often as it likes. margin: where people stand.
 */
export type PageState = 'rune' | 'read' | 'blot' | 'clean' | 'margin';

export interface CursedTome {
  page: PageState[];
  /** The line so far: a new stroke each time the quill was lifted. */
  strokes: number[][];
  /** Blots somebody has already tried to scrape. */
  scraped: number[];
  /** Whoever the curse bit last. They can do nothing until another hero has rolled. */
  shaken?: string;
  at: Record<string, number>;
  danger: number;
  last?: BoardEvent<TomeAct>;
}

export interface TomeView {
  width: number;
  height: number;
  page: PageState[];
  strokes: number[][];
  scraped: number[];
  /** Where the quill rests. */
  quill: number;
  left: number;
  heroes: BoardHero<TomeAct>[];
  reach: number[];
  danger: number;
  last?: CursedTome['last'];
}

const { WIDTH: W, HEIGHT: H } = TUNING.PUZZLE.TOME;
const near = (i: number) => {
  const x = i % W;
  return [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W].filter(
    (n) => n >= 0 && n < W * H,
  );
};
const onPage = Array.from({ length: W * H }, (_, i) => i).filter((i) => i % W > 0);
/** Like a chessboard: a line always steps from one colour to the other. */
const shade = (i: number) => ((i % W) + Math.floor(i / W)) % 2;
const stand = (k: number) => (k % H) * W;

export const quillOf = (t: Pick<CursedTome, 'strokes'>) => t.strokes.at(-1)!.at(-1)!;

/**
 * A page that `strokes` lines can cover and no fewer can. Each line starts and ends on the same
 * shade, so it reads one more of that shade than of the other; with that many to spare, fewer
 * lines always leave something unread.
 */
function lines(rng: Seed, strokes: number): number[][] | null {
  const used = new Set<number>();
  // Even lengths, or the first line would leave the others no room.
  const longest = Math.ceil((onPage.length * 0.8) / strokes) + 2;
  const out: number[][] = [];
  for (let s = 0; s < strokes; s++) {
    const open = onPage.filter((i) => !used.has(i) && shade(i) === 0);
    if (!open.length) return null;
    const line = [rng.choice(open)];
    used.add(line[0]);
    for (let i = line[0]; ;) {
      const next = rng.shuffle(near(i).filter((n) => n % W > 0 && !used.has(n)));
      if (!next.length || line.length >= longest) break;
      // Tightest corner first, or most of the page would be cut off and lost.
      const room = (n: number) => near(n).filter((m) => m % W > 0 && !used.has(m)).length;
      i = next.reduce((a, b) => (room(b) < room(a) ? b : a));
      line.push(i);
      used.add(i);
    }
    if (shade(line.at(-1)!) !== 0) used.delete(line.pop()!);
    if (line.length < 5) return null;
    out.push(line);
  }
  return out;
}

export function buildTome(seed: string, act: Act, heroes: string[]): CursedTome {
  const rng = new Seed(seed);
  const { STROKES, BLOTS } = TUNING.PUZZLE.TOME;
  for (;;) {
    const found = lines(rng, STROKES[act]);
    if (!found) continue;
    const runes = new Set(found.flat());
    const blots = onPage.length - runes.size;
    if (blots < BLOTS[0] || blots > BLOTS[1]) continue;
    const start = found[0][0];
    return {
      page: Array.from({ length: W * H }, (_, i) =>
        i % W === 0 ? 'margin' : i === start ? 'read' : runes.has(i) ? 'rune' : 'blot',
      ),
      strokes: [[start]],
      scraped: [],
      at: Object.fromEntries(heroes.map((n, k) => [n, stand(k)])),
      danger: 0,
    };
  }
}

/** The squares read by running straight on from the quill to `square`, or null when it cannot. */
export function traceTo(t: Pick<CursedTome, 'page' | 'strokes'>, square: number): number[] | null {
  const from = quillOf(t);
  const [dx, dy] = [(square % W) - (from % W), Math.floor(square / W) - Math.floor(from / W)];
  if ((dx && dy) || (!dx && !dy)) return null;
  const step = Math.sign(dx) + Math.sign(dy) * W;
  const path: number[] = [];
  for (let i = from + step; ; i += step) {
    if (t.page[i] !== 'rune' && t.page[i] !== 'clean') return null;
    path.push(i);
    if (i === square) return path;
  }
}

/** Why `who` may not do this, or null when they may. */
export function tomeRefusal(
  t: CursedTome,
  who: string,
  act: TomeAct,
  square: number,
  free: string[],
): string | null {
  if (!free.includes(who)) return `${who} cannot act`;
  const state = t.page[square];
  if (act === 'trace') return traceTo(t, square) ? null : 'the line cannot run straight there';
  if (act === 'leap') {
    if (state !== 'rune') return 'there is nothing to read there';
    return traceTo(t, square) ? 'the line reaches it already' : null;
  }
  if (act === 'scrape') {
    if (state !== 'blot') return 'there is no blot there';
    return t.scraped.includes(square) ? 'that blot will not shift' : null;
  }
  const at = t.strokes.at(-1)!.indexOf(square);
  if (at < 0) return 'that is not on this line';
  return square === quillOf(t) ? 'that is where the quill is' : null;
}

/** Do it, changing `t`. `check` rolls a skill for `who`; it is called only when a roll is owed. */
export function tryTome(
  t: CursedTome,
  who: string,
  act: TomeAct,
  square: number,
  free: string[],
  check: () => CheckResultView,
): BoardEvent<TomeAct> {
  const from = quillOf(t);
  const run = act === 'trace' ? traceTo(t, square)! : [];
  const event: BoardEvent<TomeAct> = {
    n: (t.last?.n ?? 0) + 1,
    who,
    act,
    square,
    path: [t.at[who]],
    hurtPct: 0,
    damage: 0,
    crossed: false,
    text: '',
  };
  t.last = event;
  /** `who` takes the quill, and whoever had it goes back to the margin. */
  const take = (path: number[]) => {
    event.path = t.at[who] === path[0] ? path : [t.at[who], ...path];
    const home = (name: string) => stand(Object.keys(t.at).indexOf(name));
    for (const [name, i] of Object.entries(t.at))
      if (name !== who && i !== home(name)) {
        event.others = [{ id: name, path: [i, home(name)] }];
        t.at[name] = home(name);
      }
    t.at[who] = path.at(-1)!;
  };
  const finish = () => {
    if (t.page.includes('rune')) return;
    event.crossed = true;
    event.text += ' The last rune goes dark. The book shuts itself, and the chain falls off.';
    for (const [k, n] of Object.keys(t.at).entries()) t.at[n] = stand(k);
  };

  if (act === 'trace') {
    t.strokes.at(-1)!.push(...run);
    for (const i of run) if (t.page[i] === 'rune') t.page[i] = 'read';
    take([from, ...run]);
    event.text = `${who} reads on. The page allows it.`;
    finish();
    return event;
  }

  const roll = check();
  const natural = roll.roll.chosen;
  const success = natural === 20 || (roll.success && natural !== 1);
  event.roll = {
    skill: TOME_CHECK[act].skill,
    natural,
    total: roll.roll.total,
    dc: roll.dc,
    success,
  };
  const slips = natural === 1 ? 2 : 1;
  t.shaken = undefined;
  if (!success) {
    event.hurtPct = act === 'leap' ? spikePct(t.danger) : dartPct * slips;
    t.danger += slips;
    if (free.length > 1) t.shaken = who;
  }

  if (act === 'leap') {
    // The quill comes down where it was going either way; the roll is for what comes up its arm.
    t.strokes.push([square]);
    t.page[square] = 'read';
    take([square]);
    event.text = success
      ? `${who} lifts the quill and sets it down again before the book notices.`
      : `The quill leaves the page, and something cold runs up it into ${who}.`;
    if (natural === 20) {
      const blot = near(square).find((i) => t.page[i] === 'blot') ?? t.page.indexOf('blot');
      if (blot >= 0) {
        t.page[blot] = 'clean';
        event.text += ' A blot dries up and flakes away.';
      }
    }
    finish();
  } else if (act === 'scrape') {
    t.scraped.push(square);
    if (success) t.page[square] = 'clean';
    if (natural === 20) for (const i of near(square)) if (t.page[i] === 'blot') t.page[i] = 'clean';
    event.text = success
      ? `${who} says the old words and the blot lifts${natural === 20 ? ', and its neighbours with it' : ''}. The line can cross there.`
      : `The blot bites back. It will not shift for anybody now.`;
  } else {
    if (success) {
      const line = t.strokes.at(-1)!;
      const cut = line.splice(line.indexOf(square) + 1);
      for (const i of cut)
        if (t.page[i] === 'read' && !t.strokes.flat().includes(i)) t.page[i] = 'rune';
      take([square]);
    }
    event.text = success
      ? `${who} talks the book round. It gives back what was read after that.`
      : `The book does not like being argued with.`;
  }
  if (t.shaken) event.text += ` ${who} is shaken, and somebody else must face it next.`;
  return event;
}

/** Whether enough was read for the book to give something up. */
export const halfRead = (t: CursedTome) => {
  const read = t.page.filter((s) => s === 'read').length;
  return read >= t.page.filter((s) => s === 'rune').length * 2;
};

export function tomeView(t: CursedTome, heroes: BoardHero<TomeAct>[]): TomeView {
  const line = t.strokes.at(-1)!;
  return {
    width: W,
    height: H,
    page: [...t.page],
    strokes: t.strokes.map((s) => [...s]),
    scraped: [...t.scraped],
    quill: quillOf(t),
    left: t.page.filter((s) => s === 'rune').length,
    heroes,
    reach: onPage.filter(
      (i) =>
        t.page[i] === 'rune' ||
        (t.page[i] === 'blot' && !t.scraped.includes(i)) ||
        (line.includes(i) && i !== quillOf(t)) ||
        !!traceTo(t, i),
    ),
    danger: t.danger,
    last: t.last && { ...t.last },
  };
}
