/**
 * The Sealed Vault (docs/core-gameplay-design.md §6.9): four dials and a lever. The code is four
 * different glyphs in order. Setting the dials is free; pulling the lever on a wrong code says how
 * many glyphs are right, and springs the blades. So the thinking is in making every pull count,
 * and the dice say what a wrong one costs.
 *
 * Pure rules. The caller supplies the dice and takes the hit points; `vaultView` is what the UI
 * sees, and never holds the code.
 *
 * @module game/rooms/codeVault
 */

import { TUNING } from '../config/tuning';
import { Seed } from '../rng/seed';
import type { Act } from './events';
import { dartPct, spikePct, type BoardEvent, type BoardHero } from './pressureFloor';
import type { CheckResultView } from './skillCheck';

/** `set2` puts the third glyph on a dial. */
export type SetAct = 'set0' | 'set1' | 'set2' | 'set3' | 'set4' | 'set5';
export type VaultAct = 'feel' | 'study' | 'pull' | SetAct;
export const setAct = (glyph: number) => `set${glyph}` as SetAct;

export const GLYPHS = [
  { mark: '▲', name: 'spire' },
  { mark: '◆', name: 'gem' },
  { mark: '■', name: 'tomb' },
  { mark: '★', name: 'star' },
  { mark: '✚', name: 'cross' },
  { mark: '☾', name: 'moon' },
];

export const VAULT_ACTS: VaultAct[] = [...GLYPHS.map((_, g) => setAct(g)), 'feel', 'study', 'pull'];

/** What each approach rolls, when it has to. Setting a dial never does. */
export const VAULT_CHECK: Record<'feel' | 'study' | 'pull', { skill: string; tags: string[] }> = {
  feel: { skill: 'Sleight of Hand', tags: ['lockpick'] },
  study: { skill: 'Investigation', tags: ['lore'] },
  pull: { skill: 'Acrobatics', tags: ['agility'] },
};

export const DIALS = 4;
const [W, H] = [7, 7];
const LEVER = W - 1;
const ORDINAL = ['first', 'second', 'third', 'fourth'];

export interface Pull {
  dials: number[];
  /** Glyphs in the right place, and glyphs in the code but on the wrong dial. */
  placed: number;
  elsewhere: number;
  /** Left on the wall by whoever failed here before. */
  old?: boolean;
}
/** Something learnt by hand: a glyph is not on that dial, or (no dial) is or is not in the code. */
interface Fact {
  glyph: number;
  dial?: number;
  holds: boolean;
}

export interface CodeVault {
  code: number[];
  /** How many glyphs the dials carry. */
  glyphs: number;
  dials: number[];
  /** Dials known to be right, which no longer turn. */
  locked: boolean[];
  facts: Fact[];
  /** Dials already felt, and studied: one try each. */
  felt: number[];
  studied: number[];
  pulls: Pull[];
  at: Record<string, number>;
  open: boolean;
  last?: BoardEvent<VaultAct>;
}

export interface VaultView {
  width: number;
  height: number;
  glyphs: number;
  dials: number[];
  locked: boolean[];
  facts: Fact[];
  felt: number[];
  studied: number[];
  /** The ledger on the floor, one row each, oldest first. */
  pulls: Pull[];
  /** How many times the lever has been pulled, by anyone. */
  pulled: number;
  open: boolean;
  heroes: BoardHero<VaultAct>[];
  reach: number[];
  danger: number;
  last?: CodeVault['last'];
}

/** Which dial stands on a square, or -1. */
export const dialAt = (square: number) => (square >= 1 && square <= DIALS ? square - 1 : -1);
export const isLever = (square: number) => square === LEVER;
const reach = [...Array.from({ length: DIALS }, (_, d) => d + 1), LEVER];

const same = (a: number[], b: number[]) => a.every((g, d) => g === b[d]);
export const score = (dials: number[], code: number[]) => {
  const placed = dials.filter((g, d) => g === code[d]).length;
  return { placed, elsewhere: dials.filter((g) => code.includes(g)).length - placed };
};

/** What has been learnt by hand of `glyph` on `dial`: ruled out, somewhere in the code, or nothing. */
export function factOf(
  v: Pick<CodeVault, 'dials' | 'locked' | 'facts'>,
  dial: number,
  glyph: number,
): 'no' | 'in' | null {
  if (v.locked.some((l, d) => l && d !== dial && v.dials[d] === glyph)) return 'no';
  const about = v.facts.filter((f) => f.glyph === glyph && (f.dial ?? dial) === dial);
  return about.some((f) => !f.holds) ? 'no' : about.length ? 'in' : null;
}

/** Put a glyph on a dial. If another dial had it, the two trade: the code never repeats one. */
function put(v: CodeVault, dial: number, glyph: number) {
  const other = v.dials.indexOf(glyph);
  if (other >= 0) v.dials[other] = v.dials[dial];
  v.dials[dial] = glyph;
}

export function buildVault(seed: string, act: Act, heroes: string[], hasKey: boolean): CodeVault {
  const rng = new Seed(seed);
  const { GLYPHS: count, MARKS } = TUNING.PUZZLE.VAULT;
  const glyphs = count[act];
  const any = () => rng.shuffle(Array.from({ length: glyphs }, (_, g) => g)).slice(0, DIALS);
  const code = any();
  const pulls: Pull[] = [];
  while (pulls.length < MARKS) {
    const dials = any();
    if (same(dials, code) || pulls.some((p) => same(p.dials, dials))) continue;
    pulls.push({ dials, ...score(dials, code), old: true });
  }
  const v: CodeVault = {
    code,
    glyphs,
    dials: any(),
    locked: code.map(() => false),
    facts: [],
    felt: [],
    studied: [],
    pulls,
    at: Object.fromEntries(heroes.map((n, k) => [n, ((k % (H - 1)) + 1) * W])),
    open: false,
  };
  if (hasKey) {
    const dial = rng.nextInt(0, DIALS - 1);
    put(v, dial, code[dial]);
    v.locked[dial] = true;
  }
  while (same(v.dials, code)) {
    const free = v.locked.flatMap((l, d) => (l ? [] : [d]));
    put(v, free[0], v.dials[free[1]]);
  }
  return v;
}

/** Why `who` may not do this, or null when they may. */
export function vaultRefusal(
  v: CodeVault,
  who: string,
  act: VaultAct,
  square: number,
  free: string[],
): string | null {
  if (!free.includes(who)) return `${who} cannot act`;
  if (act === 'pull') {
    if (!isLever(square)) return 'there is no lever there';
    return v.pulls.some((p) => same(p.dials, v.dials)) ? 'that code has been tried' : null;
  }
  const dial = dialAt(square);
  if (dial < 0) return 'there is no dial there';
  if (v.locked[dial]) return 'that dial is set for good';
  const showing = v.dials[dial];
  if (act === 'feel') {
    if (v.felt.includes(dial)) return 'nothing more to feel in that dial';
    return factOf(v, dial, showing) === 'no' ? 'that glyph is already ruled out' : null;
  }
  if (act === 'study') {
    if (v.studied.includes(dial)) return 'nothing more to see in that dial';
    return factOf(v, dial, showing) ? 'that much is already known' : null;
  }
  const glyph = Number(act.slice(3));
  if (glyph >= v.glyphs) return 'the dials have no such glyph';
  if (glyph === showing) return 'it shows that already';
  return v.locked[v.dials.indexOf(glyph)] ? 'that glyph is set on another dial' : null;
}

/** Do it, changing `v`. `check` rolls a skill for `who`; it is called only when a roll is owed. */
export function tryVault(
  v: CodeVault,
  who: string,
  act: VaultAct,
  square: number,
  check: () => CheckResultView,
): BoardEvent<VaultAct> {
  const dial = dialAt(square);
  const event: BoardEvent<VaultAct> = {
    n: (v.last?.n ?? 0) + 1,
    who,
    act,
    square,
    path: [v.at[who]],
    hurtPct: 0,
    damage: 0,
    crossed: false,
    text: '',
  };
  v.last = event;

  if (act !== 'pull' && act !== 'feel' && act !== 'study') {
    const glyph = Number(act.slice(3));
    put(v, dial, glyph);
    event.text = `${who} sets the ${ORDINAL[dial]} dial to the ${GLYPHS[glyph].name}.`;
    return event;
  }
  if (act === 'pull' && same(v.dials, v.code)) {
    v.pulls.push({ dials: [...v.dials], ...score(v.dials, v.code) });
    v.open = event.crossed = true;
    event.text = `${who} pulls the lever. Four bolts draw back, one after another, and the vault opens.`;
    for (const [k, n] of Object.keys(v.at).entries()) v.at[n] = W + 1 + (k % DIALS);
    return event;
  }

  const roll = check();
  const natural = roll.roll.chosen;
  const success = natural === 20 || (roll.success && natural !== 1);
  event.roll = {
    skill: VAULT_CHECK[act].skill,
    natural,
    total: roll.roll.total,
    dc: roll.dc,
    success,
  };
  if (!success) event.hurtPct = (act === 'pull' ? spikePct(0) : dartPct) * (natural === 1 ? 2 : 1);

  if (act === 'pull') {
    const { placed, elsewhere } = score(v.dials, v.code);
    v.pulls.push({ dials: [...v.dials], placed, elsewhere });
    event.text = `The bolts hold: ${placed} in place, ${elsewhere} on the wrong dial. ${
      success ? `${who} slips the blades.` : `The blades catch ${who}.`
    }`;
    if (natural === 20) {
      const wrong = v.dials.findIndex((g, d) => g !== v.code[d]);
      put(v, wrong, v.code[wrong]);
      v.locked[wrong] = true;
      event.text += ` The jolt drops the ${ORDINAL[wrong]} dial home.`;
    }
    return event;
  }

  const glyph = v.dials[dial];
  const { name } = GLYPHS[glyph];
  (act === 'feel' ? v.felt : v.studied).push(dial);
  if (!success) {
    event.text = `A needle in the ${ORDINAL[dial]} dial finds ${who}, who learns nothing.`;
    return event;
  }
  if (act === 'feel') {
    if (glyph === v.code[dial]) v.locked[dial] = true;
    else v.facts.push({ glyph, dial, holds: false });
    event.text = v.locked[dial]
      ? `A tumbler drops under ${who}'s fingers. The ${ORDINAL[dial]} dial is right.`
      : `${who} feels nothing catch. The ${name} does not belong on the ${ORDINAL[dial]} dial.`;
  } else {
    const holds = v.code.includes(glyph);
    v.facts.push({ glyph, holds });
    event.text = holds
      ? `The ${name} is worn from use. It is somewhere in the code.`
      : `The ${name} has never been touched. It is not in the code.`;
  }
  return event;
}

/** Whether the party got near enough for the door to give something up. */
export const halfCracked = (v: CodeVault) => v.pulls.some((p) => !p.old && p.placed >= 2);

export function vaultView(v: CodeVault, heroes: BoardHero<VaultAct>[]): VaultView {
  return {
    width: W,
    height: H,
    glyphs: v.glyphs,
    dials: [...v.dials],
    locked: [...v.locked],
    facts: v.facts.map((f) => ({ ...f })),
    felt: [...v.felt],
    studied: [...v.studied],
    // shortcut: the floor has room for the last six pulls, deepen the board if people need more
    pulls: v.pulls.slice(1 - H).map((p) => ({ ...p, dials: [...p.dials] })),
    pulled: v.pulls.length,
    open: v.open,
    heroes,
    reach: reach.filter((i) => !v.locked[dialAt(i)]),
    danger: 0,
    last: v.last && { ...v.last },
  };
}
