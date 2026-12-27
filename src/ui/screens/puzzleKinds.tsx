/**
 * What each board puzzle says and draws: the words in its menus and what its squares look like.
 * `PuzzleBoard` does everything they share.
 *
 * @module ui/screens/puzzleKinds
 */

import {
  SPAN_CHECK,
  type SpanAct,
  type SpanHero,
  type SpanView,
} from '../../game/rooms/collapsingSpan';
import {
  MIRROR_CHECK,
  seemingLight,
  type HallView,
  type MirrorAct,
  type Point,
} from '../../game/rooms/mirrorHall';
import {
  PLATE_CHECK,
  spikePct,
  type FloorView,
  type PlateAct,
} from '../../game/rooms/pressureFloor';
import {
  NOTCHES,
  RING_CHECK,
  RING_NAMES,
  seemingTurn,
  wouldBurn,
  type LockView,
  type RingAct,
} from '../../game/rooms/sigilLock';
import {
  DIALS,
  GLYPHS,
  VAULT_CHECK,
  dialAt,
  factOf,
  isLever,
  setAct,
  type VaultAct,
  type VaultView,
} from '../../game/rooms/codeVault';
import {
  DARK_CHECK,
  HUNTER,
  foreseen,
  isBeside,
  plan,
  type DarkAct,
  type DarkHero,
  type DarkView,
} from '../../game/rooms/darkHall';
import {
  TOME_CHECK,
  traceTo,
  type TomeAct,
  type TomeView,
} from '../../game/rooms/cursedTome';
import {
  FACE_CHECK,
  faceAt,
  type FaceAct,
  type FacesView,
} from '../../game/rooms/stoneFaces';
import {
  HOARD_CHECK,
  TRAY,
  denSquares,
  drawOdds,
  type HoardAct,
  type HoardView,
} from '../../game/rooms/hoard';
import {
  CAMP_ACTS,
  CAMP_CHECK,
  FIRES,
  PLACES,
  costOf,
  creep,
  eyesAt,
  isFire,
  isLit,
  placeOf,
  restFrom,
  rolls,
  sleepLeft,
  woodRefusal,
  type CampAct,
  type CampHero,
  type CampView,
  type Kin,
} from '../../game/rooms/camp';
import {
  MARKET_CHECK,
  RIVAL,
  SPOTS,
  STALLS,
  WATCHMAN,
  baitsFor,
  isOpen,
  litBy,
  marketRefusal,
  owes,
  partsOf,
  sellsFor,
  stallAt,
  trailOf,
  watched,
  type MarketAct,
  type MarketHero,
  type MarketView,
  type Wanted,
} from '../../game/rooms/market';
import {
  FORGE_CHECK,
  HEATS,
  IMP_NAME,
  MASTERWORK,
  PLACES as FORGE_PLACES,
  finishText,
  impAt,
  isDone,
  isLay,
  isMaster,
  jobRefusal,
  layIndex,
  type ForgeAct,
  type ForgeBoardView,
  type SmithHero,
} from '../../game/rooms/forge';
import type { Piece } from '../board3d/scene';
import { TUNING } from '../../game/config/tuning';
import { TRAY_ROW } from '../board3d/hoard';
import type { PuzzleView } from '../../game/rooms/puzzles';
import type { RoomKind } from './PuzzleBoard';

/** The room's board, whichever it has, until the party forces its way past it. */
export const boardIn = (p: PuzzleView | null | undefined) =>
  p?.floor ?? p?.hall ?? p?.span ?? p?.lock ?? p?.vault ?? p?.dark ?? p?.tome ?? p?.faces ?? p?.hoard ?? p?.camp ?? p?.forge ?? p?.market;

export const FLOOR_KIND: RoomKind<PlateAct, FloorView> = {
  acts: () => ['step', 'brace', 'study'],
  name: (a) => ({ step: 'Step on it', brace: 'Pin it down', study: 'Study it' })[a],
  odds: (_, h, __, a) => `${PLATE_CHECK[a].skill} ${h.odds[a]}%`,
  price: (v, h, i, a) =>
    ({
      step:
        v.plates[i].state === 'trap'
          ? `It is a trap: leap clear or take ${h.spikes} damage.`
          : `Free if solid. If a trap, leap clear or take ${h.spikes} damage.`,
      brace: `If a trap, ${h.name} holds it and stays there, or takes ${h.spikes} damage.`,
      study: `Learn what it is, or take ${h.dart} damage.`,
    })[a],
  refuse: (v, i, a, free) => {
    if (a === 'brace' && free < 2) return 'Somebody has to be left to cross.';
    if (a !== 'study') return null;
    if (v.studied.includes(i)) return 'Already studied. Nothing more to learn.';
    return v.plates[i].state === 'hidden' ? null : 'You already know what it is.';
  },
  direct: (v, i) => (v.plates[i].state === 'safe' ? 'step' : null),
  say: (v, i) => {
    const { state, traps } = v.plates[i];
    const touch = `${traps} ${traps === 1 ? 'trap touches' : 'traps touch'} it`;
    return {
      hidden: v.studied.includes(i) ? 'Untouched plate, already studied' : 'Untouched plate',
      safe: 'Known to be solid',
      trap: 'Known trap',
      open: `Solid. ${touch}`,
      held: `Trap, held down. ${touch}`,
      sprung: 'Sprung trap',
      broken: 'Fallen away',
    }[state];
  },
  intro:
    'Reach the far ledge. A number is how many traps touch that plate, corners included. Pick a plate to try it.',
  dangerNote: (v) => `spikes now take ${spikePct(v.danger)}% of a hero's hit points.`,
  spent: 'holding a plate',
  hurt: 'Spikes piercing',
  linger: 0,
  field: () => ({ plated: true }),
  marks: (v) => ({ plates: v.plates }),
  cell: (v, i) => {
    const { state, traps } = v.plates[i];
    const mark = { trap: '✕', sprung: '✕', safe: '✓' } as Record<string, string>;
    return { state, content: traps ?? mark[state] };
  },
  // The figure stands on its own number.
  tag: (v, h) => <b>{v.plates[h.square].traps}</b>,
};

const mirrorAt = (v: HallView, i: number) => v.mirrors.find((m) => m.square === i);
const unfoundAt = (v: HallView, i: number) => v.unfound[Math.floor(i / v.width)];
/** Counts are painted at the far end of each row. */
const rowEnd = (v: HallView, i: number) => i % v.width === v.width - 1;
const ghostOf = (v: HallView, eyed: number | null) =>
  eyed != null && mirrorAt(v, eyed)?.lit ? seemingLight(v, eyed) : undefined;
const points = (line: Point[]) => line.map((p) => p.join()).join(' ');

export const HALL_KIND: RoomKind<MirrorAct, HallView> = {
  acts: () => ['turn', 'smash', 'study'],
  name: (a) => ({ turn: 'Turn it', smash: 'Smash it', study: 'Look into it' })[a],
  odds: (v, h, i, a) =>
    a === 'turn' && !mirrorAt(v, i)?.lit ? 'No roll' : `${MIRROR_CHECK[a].skill} ${h.odds[a]}%`,
  price: (v, h, i, a) =>
    ({
      turn: mirrorAt(v, i)?.lit
        ? `It turns either way. Get clear, or take ${h.spikes} damage and a dark mirror swings.`
        : 'It is dark, so this is free.',
      smash: `Light goes straight through. Fail, and take ${h.spikes} damage.`,
      study: `Learn if it is false, or take ${h.dart} damage.`,
    })[a],
  refuse: (v, i, a) => {
    if (a === 'smash' && v.needed.includes(i)) return 'The light has no way through without it.';
    if (a !== 'study') return null;
    if (mirrorAt(v, i)?.state !== 'unsure') return 'You already know what it is.';
    return v.studied.includes(i) ? 'Already studied. Nothing more to learn.' : null;
  },
  say: (v, i) => {
    const m = mirrorAt(v, i);
    const left = unfoundAt(v, i);
    if (!m) {
      if (rowEnd(v, i) && left != null)
        return `${left} false ${left === 1 ? 'mirror' : 'mirrors'} still unfound in this row`;
      return '';
    }
    const what = {
      unsure: `Mirror that may be false: ${left} unfound in this row`,
      true: 'True mirror',
      false: 'False mirror, found out',
    }[m.state];
    return `${what}. Leans ${m.lean === '/' ? 'right' : 'left'}${m.lit ? ', in the light' : ''}`;
  },
  intro:
    'Turn the mirrors until the light reaches the eye at the far end. Point at one in the light to see where it would seem to go. Dark ones turn for free. Grey glass may be false and bend light the other way: the number at the end of a row is how many in it are.',
  dangerNote: (v) => `the light now burns for ${spikePct(v.danger)}% of a hero's hit points.`,
  hurt: 'Light radiant',
  linger: 700,
  field: (v) => ({ hall: { lamp: v.lamp, eye: v.eye } }),
  marks: (v, eyed) => ({
    mirrors: v.mirrors,
    light: { line: v.light, open: v.open },
    ghost: ghostOf(v, eyed),
    signs: v.unfound.flatMap((n, y) =>
      n == null
        ? []
        : [{ square: (y + 1) * v.width - 1, text: String(n), color: n ? 'oxblood-lit' : 'ash' }],
    ),
  }),
  cell: (v, i) => {
    const m = mirrorAt(v, i);
    if (m) return { state: `mirror-${m.state}`, content: null };
    const left = rowEnd(v, i) ? unfoundAt(v, i) : null;
    return { state: left ? 'count' : 'bare', content: left };
  },
  overlay: (v, eyed) => {
    const ghost = ghostOf(v, eyed);
    return (
      <svg className="gt-hall" viewBox={`0 0 ${v.width} ${v.height}`} aria-hidden="true">
        {v.mirrors.map(({ square, lean, state }) => {
          const [x, y] = [square % v.width, Math.floor(square / v.width)];
          const [a, b] = lean === '/' ? [0.85, 0.15] : [0.15, 0.85];
          return (
            <line
              key={square}
              data-glass={state}
              x1={x + 0.15}
              y1={y + a}
              x2={x + 0.85}
              y2={y + b}
            />
          );
        })}
        <polyline data-light={v.open ? 'open' : 'shut'} points={points(v.light)} />
        {ghost && <polyline data-light="ghost" points={points(ghost)} />}
        <circle data-light="shut" cx={0.08} cy={v.lamp + 0.5} r={0.16} />
        <circle
          data-light={v.open ? 'open' : 'eye'}
          cx={v.width - 0.08}
          cy={v.eye + 0.5}
          r={0.16}
        />
      </svg>
    );
  },
};

const wayTo = (h: SpanHero | undefined, i: number | null) => (i == null ? undefined : h?.ways[i]);

export const SPAN_KIND: RoomKind<SpanAct, SpanView> = {
  acts: () => ['cross', 'leap', 'wedge'],
  name: (a) => ({ cross: 'Walk there', leap: 'Leap to it', wedge: 'Wedge it' })[a],
  odds: (_, h, i, a) =>
    a === 'cross' && wayTo(h, i)?.free ? 'No roll' : `${SPAN_CHECK[a].skill} ${h.odds[a]}%`,
  price: (v, h, i, a) => {
    if (a === 'wedge')
      return `It will bear 2 more. Fail, and take ${h.dart} damage. One try at each slab.`;
    if (a === 'leap')
      return `Only this slab takes the weight. Fall short, and take ${h.spikes} damage.`;
    const bears = v.slabs[i].bears ?? 0;
    return wayTo(h, i)?.free
      ? `It holds. Every slab on the way bears ${h.weight} less after.`
      : `It bears ${bears}, ${h.name} weighs ${h.weight}. Make it, or take ${h.spikes} damage and crack the stone around.`;
  },
  refuse: (v, i, a, _, h) => {
    if (wayTo(h, i)?.acts.includes(a)) return null;
    const { bears = 0, wedged } = v.slabs[i];
    if (a === 'cross') return v.heroes.some((o) => o.square === i) ? 'Taken.' : 'Too far to step.';
    if (a === 'leap')
      return wayTo(h, i)?.free
        ? 'No need: it can be walked to.'
        : bears < h.weight
          ? 'It would not take the landing.'
          : 'There is nowhere two slabs off to leap from.';
    if (wedged) return 'Already tried. The joint will take no more.';
    return bears > 1 ? 'It is sound enough as it is.' : 'Too far to reach.';
  },
  // A walk that leaves the last slab sound needs no second thought.
  direct: (_, i, h) => (wayTo(h, i)?.free && !wayTo(h, i)!.acts.includes('wedge') ? 'cross' : null),
  reach: (h) => Object.keys(h.ways).map(Number),
  say: (v, i) => {
    const { state, bears, wedged } = v.slabs[i];
    if (state === 'bank') return i % v.width ? 'Far bank' : 'Near bank';
    if (state === 'fallen') return 'Fallen away';
    return `Slab that will bear ${bears}${wedged ? ', wedged' : ''}`;
  },
  intro:
    'Get everyone over. The number on a slab is the weight it will still bear; the number by a name is what they weigh, and they wear that much off every slab they cross. Squares edged in gold take a roll.',
  spent: 'across',
  hurt: 'Fall bludgeoning',
  linger: 300,
  field: () => ({ plated: true, span: true }),
  marks: (v, eyed, h) => ({
    slabs: v.slabs,
    // Marked apart: these take a roll.
    provoke: new Set(
      Object.entries(h?.ways ?? {}).flatMap(([i, w]) => (w.free ? [] : [Number(i)])),
    ),
    route: (wayTo(h, eyed)?.path ?? []).map((i) => ({
      x: i % v.width,
      y: Math.floor(i / v.width),
    })),
  }),
  cell: (v, i) => {
    const { state, bears } = v.slabs[i];
    return { state: state === 'slab' ? `bears-${Math.min(2, bears!)}` : state, content: bears };
  },
  overlay: (v, eyed, h) => {
    const path = wayTo(h, eyed)?.path;
    return (
      path && (
        <svg className="gt-hall" viewBox={`0 0 ${v.width} ${v.height}`} aria-hidden="true">
          <polyline
            data-light="ghost"
            points={points(path.map((i) => [(i % v.width) + 0.5, Math.floor(i / v.width) + 0.5]))}
          />
        </svg>
      )
    );
  },
  tag: (_, h) => <b>{h.weight}</b>,
};

const ringOf = (v: LockView, i: number | null) => v.rings.findIndex((r) => r.square === i);
const wayOf = (a?: RingAct) => (a === 'left' ? -1 : 1);
/** Where every ring would go if the one on square `i` were turned, going by what is known. */
const ghostsOf = (v: LockView, i: number | null, a?: RingAct) => {
  const ring = ringOf(v, i);
  return ring < 0 || a === 'hold' || a === 'study' ? [] : seemingTurn(v, ring, wayOf(a));
};
const dragsOf = (v: LockView, ring: number, way: 1 | -1) => {
  const { drags, count } = v.rings[ring];
  if (!drags)
    return count > 1
      ? 'Drags both others, not known which way.'
      : 'Drags one other, not known which.';
  const each = drags.map(
    ([r, w]) =>
      `the ${RING_NAMES[r]} ${v.rings[r].held ? 'nowhere' : w * way > 0 ? 'right' : 'left'}`,
  );
  return `Drags ${each.join(' and ')}.`;
};

export const LOCK_KIND: RoomKind<RingAct, LockView> = {
  acts: () => ['right', 'left', 'hold', 'study'],
  name: (a) =>
    ({
      right: 'Turn it right',
      left: 'Turn it left',
      hold: 'Hold it still',
      study: 'Listen to it',
    })[a],
  odds: (v, h, i, a) => {
    const burn = a === 'hold' || a === 'study' ? 'yes' : wouldBurn(v, ringOf(v, i), wayOf(a));
    const roll = `${RING_CHECK[a].skill} ${h.odds[a]}%`;
    return burn === 'no' ? 'No roll' : burn === 'yes' ? roll : `${roll}, or no roll`;
  },
  price: (v, h, i, a) => {
    const ring = ringOf(v, i);
    if (a === 'hold') return `It sits out the next turn. Fail, and take ${h.dart} damage.`;
    if (a === 'study') return `Learn what it drags, or take ${h.dart} damage.`;
    const burn = wouldBurn(v, ring, wayOf(a));
    const cost = `Fail, and take ${h.spikes} damage.`;
    return `${dragsOf(v, ring, wayOf(a))}${
      burn === 'yes' ? ` Moves a burning sigil. ${cost}` : burn === 'maybe' ? ` ${cost}` : ''
    }`;
  },
  refuse: (v, i, a) => {
    const r = v.rings[ringOf(v, i)];
    if (a === 'study')
      return r.drags
        ? 'You already know what it drags.'
        : r.studied
          ? 'Already tried. Turning it will tell.'
          : null;
    if (r.held) return 'It is being held.';
    return a === 'hold' && v.rings.some((o) => o.held) ? 'One ring at a time.' : null;
  },
  say: (v, i) => {
    const ring = ringOf(v, i);
    if (ring < 0) return '';
    const { notch, lit, held } = v.rings[ring];
    const place = lit
      ? 'burning at the gate'
      : notch <= NOTCHES / 2
        ? `${notch} right of the gate`
        : `${NOTCHES - notch} left of the gate`;
    return `Sigil of the ${RING_NAMES[ring]}, ${place}${held ? ', held still' : ''}. ${dragsOf(v, ring, 1)}`;
  },
  intro:
    'Bring all three sigils round to the gate at once. Turning a ring drags others with it: point at one to see where they would go. A sigil at the gate burns, and moving it takes a roll. Anything else turns for free.',
  hurt: 'Fire fire',
  linger: 900,
  aside: true,
  field: (v) => ({ rings: v.rings.length }),
  // On the 3D board the rings are round, so the corners of the grid come in to meet them.
  spot: (v, i) => {
    const mid = (v.width - 1) / 2;
    const [dx, dy] = [(i % v.width) - mid, Math.floor(i / v.width) - mid];
    const pull = Math.max(Math.abs(dx), Math.abs(dy)) / (Math.hypot(dx, dy) || 1);
    return { x: mid + dx * pull, y: mid + dy * pull };
  },
  marks: (v, eyed, _, a) => ({
    lock: { rings: v.rings, ghosts: ghostsOf(v, eyed, a) },
    // The rings show all this themselves.
    reach: new Set(),
    cursor: null,
  }),
  cell: (v, i) => {
    const r = v.rings[ringOf(v, i)];
    if (!r) return { state: 'bare', content: null };
    return { state: r.lit ? 'burning' : r.held ? 'safe' : 'sigil', content: r.drags ? '◆' : '?' };
  },
  overlay: (v, eyed, _, a) => {
    const mid = v.width / 2;
    const ghosts = ghostsOf(v, eyed, a);
    return (
      <svg className="gt-hall" viewBox={`0 0 ${v.width} ${v.height}`} aria-hidden="true">
        {v.rings.map((_r, r) => (
          <rect
            key={r}
            x={mid - r - 1}
            y={mid - r - 1}
            width={2 * r + 2}
            height={2 * r + 2}
            rx={0.4}
          />
        ))}
        <path d={`M${mid - 0.5} 0.02H${mid + 0.5}`} />
        {ghosts.map(([r, w]) => {
          const angle = ((v.rings[r].notch + w) * 2 * Math.PI) / NOTCHES;
          const [x, y] = [Math.sin(angle), -Math.cos(angle)];
          const push = (r + 1) / Math.max(Math.abs(x), Math.abs(y));
          return (
            <circle key={r} data-light="ghost" cx={mid + x * push} cy={mid + y * push} r={0.24} />
          );
        })}
      </svg>
    );
  },
};

/** A colour each, so a line of the ledger reads at a glance. The shape alone still tells. */
const GLYPH_COLOR = ['bone', 'brass-lit', 'violet-lit', 'verd-lit', 'oxblood-lit', 'bone-dim'];
const DIAL_NAMES = ['First', 'Second', 'Third', 'Fourth'];
/** The pull written on the row square `i` is in, below the dials. */
const lineOf = (v: VaultView, i: number) => v.pulls[Math.floor(i / v.width) - 1];
/** What the floor or a dial shows on square `i`, and in what colour. */
const paintOf = (v: VaultView, i: number): { text: string; color: string } | null => {
  const [x, y] = [i % v.width, Math.floor(i / v.width)];
  const line = lineOf(v, i);
  const glyph = (y ? line?.dials : v.dials)?.[x - 1];
  if (glyph != null) return { text: GLYPHS[glyph].mark, color: GLYPH_COLOR[glyph] };
  if (line && x === DIALS + 1) return { text: `${line.placed}●`, color: 'verd-lit' };
  if (line && x === DIALS + 2) return { text: `${line.elsewhere}○`, color: 'brass-lit' };
  return null;
};

export const VAULT_KIND: RoomKind<VaultAct, VaultView> = {
  acts: (_, i) => (isLever(i) ? ['pull'] : ['feel', 'study']),
  tiles: (v, i) => {
    const dial = dialAt(i);
    if (dial < 0) return [];
    return GLYPHS.slice(0, v.glyphs).map(({ mark, name }, g) => {
      const here = v.dials[dial] === g;
      const fact = factOf(v, dial, g);
      return {
        act: setAct(g),
        mark,
        label: name[0].toUpperCase() + name.slice(1),
        state: here ? 'here' : (fact ?? undefined),
        note: here ? 'now' : fact === 'no' ? 'not here' : fact === 'in' ? 'in code' : undefined,
        no: here || v.locked[v.dials.indexOf(g)] === true,
      };
    });
  },
  name: (a) => (a === 'pull' ? 'Pull the lever' : a === 'feel' ? 'Feel for it' : 'Look for wear'),
  odds: (_, h, __, a) =>
    a === 'pull'
      ? `${VAULT_CHECK.pull.skill} ${h.odds.pull}%, or no roll`
      : a === 'feel' || a === 'study'
        ? `${VAULT_CHECK[a].skill} ${h.odds[a]}%`
        : 'No roll',
  price: (v, h, i, a) => {
    if (a === 'pull')
      return `If the code is wrong, you learn how wrong. Dodge the blades, or take ${h.spikes} damage.`;
    const { name } = GLYPHS[v.dials[dialAt(i)]];
    return a === 'feel'
      ? `Learn whether the ${name} is right on this dial, or take ${h.dart} damage.`
      : `Learn whether the ${name} is in the code at all, or take ${h.dart} damage.`;
  },
  refuse: (v, i, a) => {
    if (a === 'pull')
      return v.pulls.some((p) => p.dials.every((g, d) => g === v.dials[d]))
        ? 'That code has been tried. Set the dials to another.'
        : null;
    const dial = dialAt(i);
    const fact = factOf(v, dial, v.dials[dial]);
    if ((a === 'feel' ? v.felt : v.studied).includes(dial)) return 'Already tried on this dial.';
    if (fact === 'no') return 'You already know it is wrong here.';
    return a === 'study' && fact ? 'You already know it is in the code.' : null;
  },
  say: (v, i) => {
    if (isLever(i)) return 'Lever';
    const dial = dialAt(i);
    if (dial >= 0)
      return `${DIAL_NAMES[dial]} dial, showing the ${GLYPHS[v.dials[dial]].name}${v.locked[dial] ? ', set for good' : ''}`;
    const line = lineOf(v, i);
    if (!line || i % v.width !== DIALS + 1) return '';
    const code = line.dials.map((g) => GLYPHS[g].name).join(', ');
    return `${line.old ? 'Scratched here before you' : 'Tried'}: ${code}. ${line.placed} in place, ${line.elsewhere} on the wrong dial`;
  },
  intro:
    'Four different glyphs, in the right order, open the vault. Setting the dials is free. Each code tried is written on the floor: ● counts glyphs in the right place, ○ glyphs that belong on another dial. The first line was left by somebody who got no further.',
  hurt: 'Blades slashing',
  linger: 1500,
  aside: true,
  below: (v) => v.pulls.length + 1,
  field: () => ({ vault: true }),
  marks: (v) => ({
    vault: v,
    signs: Array.from({ length: v.width * v.height }, (_, square) => square).flatMap((square) => {
      const paint = paintOf(v, square);
      return paint ? [{ square, ...paint }] : [];
    }),
    // The dials and the lever stand up from the floor: no need to mark them out.
    reach: new Set(),
  }),
  cell: (v, i) => {
    const paint = paintOf(v, i);
    const dial = dialAt(i);
    return {
      state: isLever(i)
        ? 'lever'
        : dial < 0
          ? paint
            ? 'line'
            : 'bare'
          : v.locked[dial]
            ? 'dial-set'
            : 'dial',
      content: isLever(i)
        ? 'Pull'
        : paint && <span style={{ color: `var(--${paint.color})` }}>{paint.text}</span>,
    };
  },
};

const centre = (v: { width: number }, i: number): Point => [
  (i % v.width) + 0.5,
  Math.floor(i / v.width) + 0.5,
];
/** Everywhere this hero could do `act`, and whether that takes a roll. */
const darkPlans = (v: DarkView, h: DarkHero | undefined, act: DarkAct) =>
  v.reach.flatMap((square) => {
    const p = h && plan(v, h, square, act);
    return p ? [{ square, roll: p.roll }] : [];
  });
/** What the thing would do about it: only worth showing once an approach is being weighed. */
const huntOf = (v: DarkView, eyed: number | null, h?: DarkHero, act?: DarkAct) =>
  eyed != null && h && act && plan(v, h, eyed, act) ? foreseen(v, h, eyed, act) : [];

export const DARK_KIND: RoomKind<DarkAct, DarkView> = {
  acts: () => ['creep', 'dash', 'throw'],
  name: (a) => ({ creep: 'Creep there', dash: 'Dash there', throw: 'Throw a stone there' })[a],
  odds: (v, h, i, a) => {
    const way = plan(v, h as DarkHero, i, a);
    return way && !way.roll ? 'No roll' : `${DARK_CHECK[a].skill} ${h.odds[a]}%`;
  },
  price: (v, h, i, a) => {
    if (a === 'throw')
      return `It goes to the noise. Fumble it, and it comes to ${h.name}. ${v.stones} left.`;
    const chain = v.barred && i === v.hunter.den ? ' Pulls the chain, and it hears that.' : '';
    const cost = `Be heard, and take ${h.spikes} damage.`;
    if (a === 'dash') return `Far and fast, and past it if need be. ${cost}${chain}`;
    return `${plan(v, h as DarkHero, i, a)?.roll ? `Right beside it. ${cost}` : 'Well clear of it.'}${chain}`;
  },
  refuse: (v, i, a, _, h) => {
    if (plan(v, h as DarkHero, i, a)) return null;
    if (a === 'throw' && !v.stones) return 'No stones left.';
    if (a !== 'throw' && v.heroes.some((o) => o.square === i)) return 'Taken.';
    return a === 'throw' && i === h.square
      ? 'That is where they stand.'
      : a === 'creep' && i === v.hunter.square
        ? 'It is standing there.'
        : 'Too far.';
  },
  reach: (h, v) => [
    ...new Set(
      (['creep', 'dash', 'throw'] as const).flatMap((a) =>
        darkPlans(v, h as DarkHero, a).map((p) => p.square),
      ),
    ),
  ],
  say: (v, i) => {
    if (v.pillars.includes(i)) return 'Pillar';
    return [
      i === v.hunter.square && HUNTER,
      i === v.hunter.den && (v.barred ? 'The chain, in its den' : 'The den, its chain pulled'),
      i === v.hunter.heard && 'where it is listening',
      i === v.door && (v.barred ? 'The door, barred' : 'The door, unbarred'),
      i !== v.hunter.square && isBeside(v.hunter.square, i) && 'right beside it',
    ]
      .filter(Boolean)
      .join(', ');
  },
  intro:
    'Something blind lives here, and it hunts by sound. Pull the chain in its den to lift the bar, then get anybody to the door. Creeping is silent unless you pass right beside it: those squares are striped. A thrown stone draws it off, and it is slow to go home. Anyone with darksight creeps further.',
  note: (v) =>
    `${v.stones} ${v.stones === 1 ? 'stone' : 'stones'} left. The door is ${v.barred ? 'barred' : 'unbarred'}.`,
  dangerNote: (v) => `its claws now take ${spikePct(v.danger)}% of a hero's hit points.`,
  hurt: 'Claws slashing',
  linger: 700,
  others: (v) => [
    {
      id: HUNTER,
      side: 'monsters',
      x: v.hunter.square % v.width,
      y: Math.floor(v.hunter.square / v.width),
      size: 1,
      down: false,
      model: {
        creature: { name: 'Ghast', type: 'undead', size: 'Medium', flies: false, actions: [] },
      },
    },
  ],
  sorted: true,
  field: (v) => ({ walls: v.pillars, dark: true }),
  marks: (v, eyed, hero, a) => {
    const h = hero as DarkHero | undefined;
    const creeps = darkPlans(v, h, 'creep');
    const way = eyed != null && h && a && a !== 'throw' ? plan(v, h, eyed, a) : null;
    const at = (i: number) => ({ x: i % v.width, y: Math.floor(i / v.width) });
    return {
      reach: new Set(creeps.map((p) => p.square)),
      provoke: new Set(creeps.flatMap((p) => (p.roll ? [p.square] : []))),
      danger: new Set(v.reach.filter((i) => isBeside(v.hunter.square, i))),
      threat: new Set(huntOf(v, eyed, h, a)),
      route: (way?.path ?? []).map(at),
      words: [
        { square: v.door, wide: 1, text: 'Door', color: v.barred ? 'oxblood-lit' : 'verd-lit' },
        { square: v.hunter.den, wide: 1, text: 'Chain', color: v.barred ? 'brass-lit' : 'ash' },
      ],
    };
  },
  cell: (v, i) => {
    if (v.pillars.includes(i)) return { state: 'broken', content: null };
    const text =
      i === v.hunter.square ? (i === v.hunter.den ? '☠ Chain' : '☠') : i === v.hunter.den ? 'Chain' : i === v.door ? 'Door' : null;
    return {
      state: isBeside(v.hunter.square, i) ? 'heard' : text ? 'word' : 'bare',
      content: text,
    };
  },
  overlay: (v, eyed, hero, a) => {
    const h = hero as DarkHero | undefined;
    const way = eyed != null && h && a && a !== 'throw' ? plan(v, h, eyed, a)?.path : null;
    const hunt = huntOf(v, eyed, h, a);
    return (
      <svg className="gt-hall" viewBox={`0 0 ${v.width} ${v.height}`} aria-hidden="true">
        {way && <polyline data-light="ghost" points={points(way.map((i) => centre(v, i)))} />}
        {hunt.length > 1 && (
          <polyline data-light="hunt" points={points(hunt.map((i) => centre(v, i)))} />
        )}
      </svg>
    );
  },
  tag: (_, h) => ((h as DarkHero).pace > 2 ? <b>darksight</b> : null),
};

export const TOME_KIND: RoomKind<TomeAct, TomeView> = {
  acts: (v, i) => {
    const state = v.page[i];
    return state === 'blot' ? ['scrape'] : state === 'read' ? ['unsay'] : ['trace', 'leap'];
  },
  name: (a) =>
    ({
      trace: 'Read on to here',
      leap: 'Lift the quill to here',
      scrape: 'Scrape the blot away',
      unsay: 'Take it back to here',
    })[a],
  odds: (_, h, __, a) => (a === 'trace' ? 'No roll' : `${TOME_CHECK[a].skill} ${h.odds[a]}%`),
  price: (_, h, __, a) =>
    ({
      trace: 'Straight on, over runes nobody has read.',
      leap: `It moves either way. Fail, and take ${h.spikes} damage and be shaken.`,
      scrape: `The line could cross here. Fail, and take ${h.dart} damage and be shaken. One try.`,
      unsay: `All that was read since is unread again. Fail, and take ${h.dart} damage and be shaken.`,
    })[a],
  refuse: (v, i, a) => {
    if (a === 'trace') return traceTo(v, i) ? null : 'The line cannot run straight there.';
    if (a === 'leap')
      return v.page[i] !== 'rune'
        ? 'Nothing to read there.'
        : traceTo(v, i)
          ? 'No need: the line reaches it.'
          : null;
    return null;
  },
  direct: (v, i) => (traceTo(v, i) ? 'trace' : null),
  say: (v, i) =>
    ({
      margin: '',
      rune: 'Unread rune',
      read: i === v.quill ? 'Where the quill rests' : 'Rune already read',
      blot: v.scraped.includes(i) ? 'Blot that will not shift' : 'Blot',
      clean: 'Scraped clean: the line may cross',
    })[v.page[i]],
  intro:
    'Read every rune once, in one line, and the book lets go. Pick a rune straight on from the quill to read up to it, for free. Blots are in the way. Lifting the quill to start again elsewhere takes a roll, and this page cannot be read without doing it, so plan where. Whoever fails is shaken until somebody else has rolled.',
  note: (v) => `${v.left} ${v.left === 1 ? 'rune' : 'runes'} left to read.`,
  dangerNote: (v) => `lifting the quill now risks ${spikePct(v.danger)}% of a hero's hit points.`,
  spent: 'shaken',
  hurt: 'Curse psychic',
  linger: 500,
  sorted: true,
  field: () => ({}),
  marks: (v) => ({
    ink: { page: v.page, strokes: v.strokes },
    // Lit up: what can be read for free. Everything else takes a roll.
    reach: new Set(v.reach.filter((i) => traceTo(v, i))),
  }),
  cell: (v, i) => ({
    state: v.page[i] === 'margin' ? 'bare' : `page-${v.page[i]}`,
    content: v.page[i] === 'rune' ? '◆' : null,
  }),
  overlay: (v) => (
    <svg className="gt-hall" viewBox={`0 0 ${v.width} ${v.height}`} aria-hidden="true">
      {v.strokes.map((line) => (
        <g key={line[0]}>
          <polyline data-light="open" points={points(line.map((i) => centre(v, i)))} />
          <circle data-light="open" cx={centre(v, line[0])[0]} cy={centre(v, line[0])[1]} r={0.13} />
        </g>
      ))}
      <circle data-light="ghost" cx={centre(v, v.quill)[0]} cy={centre(v, v.quill)[1]} r={0.3} />
    </svg>
  ),
  tag: (_, h) => (h.holding ? <b>shaken</b> : null),
};

/** What a face has said, with what is known of it, as written on the floor beside it. */
const lineFor = (v: FacesView, f: number) => {
  const { name, words, known, wrong } = v.faces[f];
  const what =
    v.keeper === f ? 'keeper' : known === 'false' ? 'liar' : known === 'true' ? 'true' : '';
  const notes = [what, wrong ? 'not the keeper' : ''].filter(Boolean).join(', ');
  return {
    text: `${name}${notes ? ` (${notes})` : ''}: ${words ?? 'says nothing.'}`,
    color:
      v.keeper === f
        ? 'brass-lit'
        : known === 'false'
          ? 'oxblood-lit'
          : known === 'true'
            ? 'verd-lit'
            : words
              ? 'bone'
              : 'ash',
  };
};
/** How many squares of floor the words run over. */
const WORDS = 6;

export const FACES_KIND: RoomKind<FaceAct, FacesView> = {
  acts: () => ['name', 'ask', 'read'],
  name: (a) => ({ name: 'Name it the keeper', ask: 'Bid it speak', read: 'Look it in the eye' })[a],
  odds: (_, h, __, a) =>
    a === 'name'
      ? `${FACE_CHECK.name.skill} ${h.odds.name}%, or no roll`
      : `${FACE_CHECK[a].skill} ${h.odds[a]}%`,
  price: (_, h, __, a) =>
    ({
      name: `If it is, the door opens. If not, stand your ground or take ${h.spikes} damage.`,
      ask: `Hear what it has to say, or take ${h.dart} damage. It is asked once.`,
      read: `Learn whether it lies, or take ${h.dart} damage. One look.`,
    })[a],
  refuse: (v, i, a) => {
    const f = v.faces[faceAt(i)];
    if (a === 'name') return f.wrong ? 'It has already said no.' : null;
    if (a === 'ask')
      return f.words ? 'It has said its piece.' : f.asked ? 'It will not be asked again.' : null;
    if (f.known) return 'You already know if it lies.';
    return f.studied ? 'Already tried. Nothing more to read.' : null;
  },
  say: (v, i) => {
    const f = faceAt(i);
    return f < 0 ? '' : lineFor(v, f).text;
  },
  intro:
    'One of these faces keeps the door. Name it, and the door opens without a roll. Some always lie and the rest never do. Work out who can be believed. A silent face can be asked to speak, and any face can be looked in the eye.',
  note: (v) => `Exactly ${v.liars} of the ${v.faces.length} faces lie.`,
  dangerNote: (v) => `a wrong name now risks ${spikePct(v.danger)}% of a hero's hit points.`,
  hurt: 'Gale bludgeoning',
  linger: 900,
  aside: 'far',
  field: (v) => ({ faces: v.faces.length }),
  marks: (v) => ({
    faces: v.faces,
    words: v.faces.map((f, k) => ({ square: f.square + 1, wide: WORDS, ...lineFor(v, k) })),
    reach: new Set(),
  }),
  cell: (v, i) => {
    const f = v.faces[faceAt(i)];
    return f
      ? {
          state: v.keeper === faceAt(i) ? 'held' : f.wrong ? 'broken' : 'face',
          content: f.name,
        }
      : { state: 'bare', content: null };
  },
  overlay: (v) => (
    <svg className="gt-hall gt-words" viewBox={`0 0 ${v.width} ${v.height}`} aria-hidden="true">
      {v.faces.map((_, f) => {
        const { text, color } = lineFor(v, f);
        return (
          <text key={f} x={1.12} y={f + 0.6} style={{ fill: `var(--${color})` }}>
            {text}
          </text>
        );
      })}
    </svg>
  ),
};

const LOOT_NAMES = {
  coins: 'Coins',
  vial: 'Vial',
  chest: 'Chest',
  embers: 'Embers',
  prize: 'Its prize',
};
const lootOn = (v: HoardView, i: number) => v.loot.find((l) => l.square === i);
const inDen = (v: HoardView, i: number) => denSquares(v.den).includes(i);
const { HUSH, HANDS, WAKES } = TUNING.HOARD;

export const HOARD_KIND: RoomKind<HoardAct, HoardView> = {
  acts: (v, i) => {
    if (inDen(v, i)) return ['hush'];
    const l = lootOn(v, i);
    return l?.kind === 'chest' && !l.what ? ['take', 'study'] : ['take'];
  },
  name: (a) => ({ take: 'Take it', study: 'Look it over', hush: 'Hum it deeper asleep' })[a],
  odds: (_, h, __, a) => `${HOARD_CHECK[a].skill} ${h.odds[a]}%`,
  price: (v, h, i, a) => {
    if (a === 'hush')
      return `Takes ${HUSH} dark stones out of the bag. Fail, and one goes in. One try.`;
    if (a === 'study')
      return `Learn what is in it, or if it bites. Fail, and a dark stone goes in the bag. One look.`;
    const l = lootOn(v, i)!;
    const [clean, slip] = [l.noise, 2 * l.noise];
    return [
      l.what && `${l.what}${l.note ? `: ${l.note}` : '.'}`,
      `Adds ${clean} noise, or ${slip} if it slips.`,
      v.free
        ? 'The first piece is free: no stone is drawn.'
        : `Then ${drawOdds(v.noise + clean)}% that it ${v.stirs + 1 >= WAKES ? 'wakes' : 'stirs'}, ${drawOdds(v.noise + slip)}% after a slip.`,
      l.kind === 'chest' && !l.what && `If it has teeth, ${h.spikes} damage and a lot of noise.`,
      l.kind === 'prize' && `Leave with this, and it hunts you from floor ${v.due}.`,
    ]
      .filter(Boolean)
      .join(' ');
  },
  refuse: (v, i, a) => {
    if (a === 'hush') return v.noise ? null : 'It is sleeping soundly already.';
    return a === 'study' && lootOn(v, i)?.studied ? 'It has been looked over.' : null;
  },
  say: (v, i) => {
    if (inDen(v, i))
      return `${v.sleeper.name}, ${v.awake ? 'awake' : v.stirs ? 'stirring in its sleep' : 'asleep'}`;
    const l = lootOn(v, i);
    if (!l) return '';
    if (l.bites) return 'Chest with teeth';
    return `${LOOT_NAMES[l.kind]}${l.what ? `, ${l.what}` : ', shut'}, ${l.noise} noise`;
  },
  intro: `Take what you dare and leave when you like: what you have taken is yours. Every piece puts its dark stones in the bag, then one stone is drawn. Draw a dark one and the sleeper stirs. Draw a second and it wakes, and you fight it for nothing more. The first piece is free. One of the chests has teeth. Each hero can carry ${HANDS}.`,
  note: (v) =>
    `${v.noise} dark stones among ${v.noise + v.calm}. ${v.stirs ? `${v.sleeper.name} has stirred: the next dark stone wakes it.` : `${v.sleeper.name} is fast asleep.`}`,
  spent: 'hands full',
  hurt: 'Teeth piercing',
  linger: 700,
  aside: true,
  exits: () => [{ action: { type: 'leavePuzzle' }, label: 'Leave with what you have' }],
  verdict: ({ last }) =>
    last?.drew
      ? {
          text: last.drew === 'dark' ? 'A dark stone: it stirs' : 'A pale stone: it sleeps on',
          good: last.drew === 'pale',
        }
      : null,
  others: (v) => [
    {
      id: v.sleeper.name,
      side: 'monsters',
      // A small one lies in the middle of its bed.
      x: (v.den % v.width) + (2 - v.sleeper.size) / 2,
      y: Math.floor(v.den / v.width) + (2 - v.sleeper.size) / 2,
      size: v.sleeper.size,
      down: false,
      asleep: !v.awake,
      model: { creature: v.sleeper.look },
    },
  ],
  field: () => ({ hoard: true }),
  marks: (v) => ({
    hoard: v,
    // The loot stands out by itself.
    reach: new Set(v.awake ? [] : v.reach.filter((i) => !inDen(v, i))),
    threat: new Set(v.stirs ? denSquares(v.den) : []),
    words: v.awake
      ? []
      : [
          {
            square: v.den,
            wide: 1,
            text: v.stirs ? 'z…' : 'z z z',
            color: v.stirs ? 'oxblood-lit' : 'bone',
          },
        ],
  }),
  cell: (v, i) => {
    const l = lootOn(v, i);
    if (inDen(v, i)) return { state: v.stirs ? 'heard' : 'face', content: null };
    return l
      ? { state: l.bites ? 'broken' : 'word', content: l.bites ? 'Teeth' : LOOT_NAMES[l.kind] }
      : { state: 'bare', content: null };
  },
  overlay: (v) => {
    const [x, y] = centre(v, v.den);
    const step = (TRAY - 0.4) / (TRAY_ROW - 1);
    return (
      <svg className="gt-hall gt-words" viewBox={`0 0 ${v.width} ${v.height}`} aria-hidden="true">
        <text x={x + 0.5} y={y + 0.6} textAnchor="middle" style={{ fill: 'var(--bone)' }}>
          {v.sleeper.name}
        </text>
        {v.loot.flatMap((l) =>
          l.bites
            ? []
            : Array.from({ length: l.noise }, (_, k) => {
                const [cx, cy] = centre(v, l.square);
                return (
                  <circle
                    key={`${l.square}-${k}`}
                    data-stone="dark"
                    cx={cx + (k - (l.noise - 1) / 2) * 0.19}
                    cy={cy + 0.34}
                    r={0.07}
                  />
                );
              }),
        )}
        {Array.from({ length: v.noise + v.calm }, (_, k) => (
          <circle
            key={k}
            data-stone={k < v.noise ? 'dark' : 'pale'}
            cx={0.2 + (k % TRAY_ROW) * step}
            cy={v.height - 0.78 + Math.floor(k / TRAY_ROW) * 0.24}
            r={0.075}
          />
        ))}
      </svg>
    );
  },
  tag: (_, h) => {
    const { carried } = h as HoardView['heroes'][number];
    return carried ? <b>{`${carried}/${HANDS}`}</b> : null;
  },
};

const { STOLEN, WATCHES, ENOUGH } = TUNING.CAMP;
const JOB_NAMES: Record<CampAct, string> = {
  low: 'Let it burn low',
  steady: 'Keep it steady',
  high: 'Build it up high',
  watch: 'Keep watch',
  gather: 'Gather wood',
  cook: 'Cook a meal',
  brew: 'Brew something',
  tale: 'Tell a tale',
  pray: 'Pray over the curse',
  read: 'Size them up',
  welcome: 'Let them keep watch',
};
const PLACE_NAMES: Record<keyof typeof PLACES, string> = {
  tale: 'The fire',
  watch: 'High rock',
  gather: 'Dead wood',
  cook: 'Cook pot',
  brew: 'Herb bench',
  pray: 'Cairn',
  stranger: 'A stranger',
};
const STRANGERS = { pilgrim: 'A pilgrim', mapmaker: 'A mapmaker', thief: 'A thief' };
const WATCH_NAMES = ['Dusk', 'Midnight', 'Before dawn'];
const KIN_NAMES: Record<Kin, string> = { beasts: 'Beasts', raiders: 'Raiders' };
const PLACE_KEYS = Object.keys(PLACES) as Array<keyof typeof PLACES>;
/** What is done on this square, if this camp has it. */
const campPlace = (v: CampView, i: number) =>
  PLACE_KEYS.find(
    (k) => PLACES[k] === i && (k !== 'pray' || v.cursed) && (k !== 'stranger' || v.stranger),
  );
const placeName = (v: CampView, k: keyof typeof PLACES) =>
  k === 'stranger' && v.stranger?.kind ? STRANGERS[v.stranger.kind] : PLACE_NAMES[k];
const jobsAt = (v: CampView, i: number) =>
  CAMP_ACTS.filter((a) => placeOf(a) === i && !(a in v.done) && !(a === 'read' && v.done.welcome));
const logs = (n: number) => `${n} ${n === 1 ? 'log' : 'logs'}`;
const paces = (n: number) => `${n} ${n === 1 ? 'pace' : 'paces'}`;
/** What this watch would bring with the fire at `fire`. */
function coming(v: CampView, fire: number): string {
  const [least, most] = creep(v, fire);
  if (!most) return 'They will come no closer.';
  if (least === most) return most >= v.near ? 'They will attack.' : `They will come ${paces(most)} closer.`;
  const said = (['beasts', 'raiders'] as const).map((kin) => {
    const [n] = creep({ ...v, kin }, fire);
    return `${KIN_NAMES[kin]} ${n >= v.near ? 'will attack' : n ? `come ${n} closer` : 'keep back'}`;
  });
  return `${said.join(', ')}.`;
}

export const CAMP_KIND: RoomKind<CampAct, CampView> = {
  acts: jobsAt,
  name: (a) => JOB_NAMES[a],
  odds: (v, h, __, a) =>
    isFire(a)
      ? `${logs(FIRES.indexOf(a))} a watch`
      : rolls(a, !!v.kin)
        ? `${CAMP_CHECK[a].skill} ${h.odds[a]}%`
        : 'No roll',
  price: (v, h, _, a) => {
    if (isFire(a)) return coming(v, FIRES.indexOf(a));
    const good = {
      watch: v.kin
        ? 'With nobody awake, they come 1 closer.'
        : 'Make out what is there. Fail, and somebody is awake at least.',
      gather: 'Bring back 2 logs. Fail, and it is 1, and the noise brings them 1 closer.',
      cook: 'Everyone wakes with temporary hit points. Half as many if it burns.',
      brew: 'A good potion or the like by morning. Fail, and it is a plain Potion of Healing.',
      tale: 'Everyone wakes with Inspiration. Fail, and nobody does.',
      pray: 'Lifts one curse by morning. Fail, and it stays.',
      read: 'Learn who they are. One look.',
      welcome: `This watch your heroes can all sleep. ${
        {
          pilgrim: 'At dawn they leave a blessing: +1 Favor.',
          mapmaker: 'At dawn they leave a map of the floors ahead.',
          thief: `They take ${STOLEN * 100}% of your gold, unless a hero is up too and catches them.`,
          unknown: `At dawn they repay you, or are gone with ${STOLEN * 100}% of your gold. A hero who is up too would catch a thief.`,
        }[v.stranger?.kind ?? 'unknown']
      }`,
    }[a];
    const burns = costOf(a);
    return [
      good,
      burns && `Burns ${logs(burns)}.`,
      a !== 'welcome' && `${h.name} can still wake ${restFrom(sleepLeft(v, h as CampHero))}.`,
    ]
      .filter(Boolean)
      .join(' ');
  },
  refuse: (v, _, a, __, h) =>
    !isFire(a) && a !== 'welcome' && (h as CampHero).busy
      ? `${h.name} has done a job this watch.`
      : woodRefusal(v, a),
  say: (v, i) => {
    if (eyesAt(v.near).includes(i))
      return `${v.kin ? KIN_NAMES[v.kin] : 'Eyes'} in the dark, ${paces(v.near)} off`;
    const k = campPlace(v, i);
    if (!k) return '';
    return [
      placeName(v, k),
      k === 'tale' && `burning ${FIRES[v.fire]}, ${logs(v.logs)} left`,
      !jobsAt(v, i).length && 'done',
    ]
      .filter(Boolean)
      .join(', ');
  },
  intro: `Get through ${WATCHES} watches. Everyone sleeps unless you give them a job, and ${ENOUGH} watches asleep are a full rest. Eyes come closer each watch: beasts fear a high fire, raiders are drawn to one. If they reach you, whoever is asleep is slow to the fight. Jobs pay at dawn.`,
  note: (v) =>
    `${WATCH_NAMES[v.watch]}. ${logs(v.logs)}, fire ${FIRES[v.fire]}. ${v.kin ? KIN_NAMES[v.kin] : 'Eyes'} ${paces(v.near)} off. ${v.guarded ? '' : 'Nobody is keeping watch. '}${coming(v, v.fire)}`,
  ready: (h) => !(h as CampHero).busy,
  // They turn in once the first watch is over.
  asleep: (v, h) => v.watch > 0 && !(h as CampHero).busy,
  hurt: 'Fire fire',
  linger: 0,
  aside: true,
  exits: (v) => [
    {
      action: { type: 'passWatch' },
      label: v.watch === WATCHES - 1 ? 'Sleep until dawn' : 'Let the watch pass',
    },
    { action: { type: 'leaveRest' }, label: 'Break camp: no rest, no rewards' },
  ],
  others: (v) =>
    v.stranger
      ? [
          {
            id: 'A stranger',
            side: 'party',
            x: PLACES.stranger % v.width,
            y: Math.floor(PLACES.stranger / v.width),
            size: 1,
            down: false,
            model: {
              creature: {
                name: 'Commoner',
                type: 'humanoid',
                size: 'Medium',
                flies: false,
                actions: [],
              },
            },
          },
        ]
      : [],
  field: () => ({ camp: true, dark: true }),
  marks: (v) => ({
    camp: v,
    // In front of each thing, which would stand on its own name; the fire needs none.
    words: PLACE_KEYS.filter((k) => k !== 'tale' && campPlace(v, PLACES[k])).map((k) => ({
      square: PLACES[k] + (k === 'stranger' ? -1 : v.width),
      wide: 1,
      text: placeName(v, k),
      color: jobsAt(v, PLACES[k]).length ? 'bone' : 'ash',
    })),
  }),
  cell: (v, i) => {
    if (eyesAt(v.near).includes(i))
      return { state: 'heard', content: v.kin ? KIN_NAMES[v.kin] : 'Eyes' };
    const k = campPlace(v, i);
    if (!k) return { state: isLit(i, v.fire) ? 'bare' : 'gloom', content: null };
    return {
      state: 'word',
      content: k === 'tale' ? `Fire, ${FIRES[v.fire]}` : placeName(v, k),
    };
  },
  tag: (_, h) => <b>{`☾${(h as CampHero).slept}/${ENOUGH}`}</b>,
};

const { ENOUGH: FINISHED, MASTER } = TUNING.FORGE.WAGER;
const flawsOf = (v: ForgeBoardView) => v.flaws.map(finishText).join(', ');
const FORGE_NAMES = {
  strike: 'Strike',
  true: 'Work a flaw out',
  bellows: 'Pump the bellows',
  chase: 'Chase it off',
};

export const FORGE_KIND: RoomKind<ForgeAct, ForgeBoardView> = {
  acts: (v, i, h) => {
    if (i === FORGE_PLACES.bellows) return ['bellows'];
    if (i !== FORGE_PLACES.anvil) return ['chase'];
    if (v.work) return ['strike', 'true'];
    // Each hero offers their own gear, and that of anyone who cannot speak up.
    const mute = (name?: string) => !v.heroes.some((o) => o.name === name && !o.down);
    return v.works.flatMap((w, k): ForgeAct[] =>
      w.pcName === h.name || mute(w.pcName) ? [`lay:${k}`] : [],
    );
  },
  name: (a, v) => (isLay(a) ? v.works[layIndex(a)].label : FORGE_NAMES[a]),
  odds: (v, h, _, a) => {
    if (!isLay(a)) return `${FORGE_CHECK[a].skill ?? 'Constitution'} ${h.odds[a]}%`;
    const { ember, gold } = v.works[layIndex(a)];
    return `${ember} Emberstone${gold ? `, ${gold} gp` : ''}`;
  },
  price: (v, _, __, a) => {
    if (isLay(a)) return v.works[layIndex(a)].gives;
    const white = v.heat === 3;
    return {
      strike: `${white ? 'White-hot: worth 2 strikes' : 'One good strike'}. Miss, and it takes ${white ? '2 flaws' : 'a flaw'}${v.next ? `${white ? ', first' : ':'} ${finishText(v.next)}` : ''}.`,
      true: `Takes out ${v.flaws.length ? finishText(v.flaws[v.flaws.length - 1]) : 'the last flaw'}. Fail, and it stays.`,
      bellows: 'Two steps hotter, or one if they tire. It cools a step every heat.',
      chase: v.stones
        ? 'Sends it back to the chimney. If it gets to the Emberstone, it takes one.'
        : 'Sends it back to the chimney. With no Emberstone to steal, it will leave a flaw.',
    }[a];
  },
  refuse: (v, _, a, __, h) => {
    if (isLay(a)) return v.works[layIndex(a)].no ?? null;
    return (h as SmithHero).busy ? `${h.name} has to get their breath back.` : jobRefusal(v, a);
  },
  say: (v, i) => {
    if (i === FORGE_PLACES.anvil)
      return v.work
        ? `Anvil. ${v.work.label}, ${HEATS[v.heat]}, ${v.shape} of ${FINISHED} strikes`
        : 'Anvil, empty';
    if (i === FORGE_PLACES.bellows) return 'Bellows';
    if (i === FORGE_PLACES.stones) return `Your Emberstone, ${v.stones}`;
    return v.work && i === impAt(v.imp) ? IMP_NAME : '';
  },
  intro: `Put something on the anvil: you pay first, then do the work. ${FINISHED} good strikes finish it, and ${MASTER} make a masterwork. The metal cools every heat, and whoever works one heat rests the next. A miss leaves a flaw, which gives something and takes something.`,
  note: (v) => {
    if (!v.work) return `The anvil is free. ${v.stones} Emberstone.`;
    return [
      `${v.work.label}: ${v.shape} of ${isDone(v) ? `${MASTER} for a masterwork` : FINISHED}.`,
      `The metal is ${HEATS[v.heat]}.`,
      v.flaws.length && `${flawsOf(v)}.`,
      `The imp is ${v.imp} ${v.imp === 1 ? 'heat' : 'heats'} from ${v.stones ? 'your Emberstone' : 'the metal'}.`,
    ]
      .filter(Boolean)
      .join(' ');
  },
  ready: (h) => !(h as SmithHero).busy,
  hurt: 'Fire fire',
  linger: 0,
  aside: true,
  exits: (v) => {
    if (!v.work)
      return [{ action: { type: 'leaveForge' }, label: 'Bank the fire and move on' }];
    const with_ = [isMaster(v) && finishText(MASTERWORK[v.work.kind]), flawsOf(v)].filter(Boolean);
    return [
      { action: { type: 'passHeat' }, label: 'Next heat' },
      {
        action: { type: 'quench' },
        label: isDone(v)
          ? `Quench it: finished${with_.length ? `, ${with_.join(', ')}` : ', no flaws'}`
          : `Give it up: ${v.work.ember} Emberstone back${v.work.gold ? ', not the gold' : ''}`,
      },
    ];
  },
  others: (v) =>
    v.work
      ? [
          {
            id: IMP_NAME,
            side: 'monsters',
            x: impAt(v.imp) % v.width,
            y: Math.floor(impAt(v.imp) / v.width),
            size: 1,
            down: false,
            model: {
              creature: { name: 'Imp', type: 'fiend', size: 'Tiny', flies: false, actions: [] },
            },
          },
        ]
      : [],
  field: () => ({ forge: true, dark: true }),
  marks: (v) => ({
    forge: v,
    words: [
      { square: FORGE_PLACES.bellows + v.width, wide: 1, text: 'Bellows', color: 'bone' },
      { square: FORGE_PLACES.stones - 1, wide: 1, text: `${v.stones} stones`, color: 'brass-lit' },
      ...(v.work
        ? [
            {
              square: FORGE_PLACES.anvil + v.width,
              wide: 1,
              text: `${v.shape}/${isDone(v) ? MASTER : FINISHED}`,
              color: isDone(v) ? 'verd-lit' : 'bone',
            },
          ]
        : []),
    ],
  }),
  cell: (v, i) => {
    if (i === FORGE_PLACES.anvil)
      return { state: 'word', content: v.work ? `${HEATS[v.heat]}, ${v.shape}/${isDone(v) ? MASTER : FINISHED}` : 'Anvil' };
    if (i === FORGE_PLACES.bellows) return { state: 'word', content: 'Bellows' };
    if (i === FORGE_PLACES.stones) return { state: 'word', content: `${v.stones} stones` };
    return v.work && i === impAt(v.imp)
      ? { state: 'heard', content: 'Imp' }
      : { state: 'bare', content: null };
  },
  tag: (_, h) => ((h as SmithHero).busy ? <b>rests</b> : null),
};

const { BELLS, HAGGLE_OFF, HAGGLE_UP } = TUNING.MARKET;
const WANTED_NAMES: Record<Wanted, string> = {
  weapon: 'Weapons',
  armor: 'Armor',
  trinket: 'Trinkets',
  potion: 'Potions',
};
const wantedName = (w: Wanted) => WANTED_NAMES[w].toLowerCase();
const bells = (n: number) => `${n} ${n === 1 ? 'bell' : 'bells'}`;
const wareAt = (v: MarketView, i: number) => {
  const ware = v.wares[stallAt(i)];
  return isOpen(v) && ware && !ware.gone ? ware : null;
};
const rivalAt = (v: MarketView, i: number) =>
  isOpen(v) && v.rival.target != null && i === v.rival.square;
const person = (v: MarketView, id: string, square: number, name: string): Piece => ({
  id,
  side: 'monsters',
  x: square % v.width,
  y: Math.floor(square / v.width),
  size: 1,
  down: false,
  model: { creature: { name, type: 'humanoid', size: 'Medium', flies: false, actions: [] } },
});

export const MARKET_KIND: RoomKind<MarketAct, MarketView> = {
  acts: (v, i, h) => {
    if (i === SPOTS.shelf) return v.stock.map((_, k): MarketAct => `buy:${k}`);
    // Each hero offers their own things, and those of anyone who cannot speak up.
    const theirs = (kind: Wanted | null, does: 'sell' | 'trade' | 'bait') =>
      v.goods.flatMap((g, k): MarketAct[] =>
        (g.who === h.name || !v.heroes.some((o) => o.name === g.who && !o.down)) &&
        (!kind || g.kind === kind)
          ? [`${does}:${k}`]
          : [],
      );
    if (i === SPOTS.scales) return theirs(null, 'sell');
    if (rivalAt(v, i)) return ['delay', ...theirs(v.rival.wants, 'bait')];
    const ware = wareAt(v, i);
    return ware ? ['take', ...theirs(ware.wants, 'trade'), 'haggle', 'steal'] : [];
  },
  name: (a, v) => {
    const { does, k } = partsOf(a);
    if (does === 'buy') return v.stock[k].item.name;
    if (does === 'sell') return v.goods[k].name;
    if (does === 'trade') return `Trade ${v.goods[k].name}`;
    if (does === 'bait') return `Offer ${v.goods[k].name}`;
    return { take: 'Buy it', haggle: 'Haggle', steal: 'Steal it', delay: 'Keep them talking' }[does];
  },
  odds: (v, h, i, a) => {
    const { does, k } = partsOf(a);
    if (does === 'buy') return `${v.stock[k].price} gp`;
    if (does === 'sell') return `+${sellsFor(v, v.goods[k])} gp`;
    if (does === 'bait') return `+${baitsFor(v, v.goods[k])} gp`;
    if (does === 'take') return `${wareAt(v, i)!.price} gp`;
    if (does === 'trade') {
      const rest = owes(wareAt(v, i)!, v.goods[k]);
      return rest ? `and ${rest} gp` : 'straight swap';
    }
    return `${MARKET_CHECK[does].skill} ${h.odds[does]}%`;
  },
  price: (v, _, i, a) => {
    const { does, k } = partsOf(a);
    const good = v.goods[k];
    const worn = good?.worn ? 'In use now. ' : '';
    if (does === 'buy') return v.stock[k].item.note;
    if (does === 'sell') {
      const short = sellsFor(v, good) < Math.floor(good.worth * TUNING.MARKET.SELL);
      return `${worn}${short ? 'All the coin they have left' : 'Half its worth'}.`;
    }
    if (does === 'bait') return `${worn}They pay, walk off with it, and lose a bell.`;
    if (does === 'delay') return 'They lose a bell. Fail, and they take no notice.';
    const ware = wareAt(v, i)!;
    if (does === 'take') return `${ware.item.name}. ${ware.item.note}`;
    if (does === 'trade') return `${worn}Taken at its full worth, ${good.worth} gp. No change given.`;
    if (does === 'haggle')
      return `${Math.round(ware.price * (1 - HAGGLE_OFF))} gp if it goes well, ${Math.round(ware.price * (1 + HAGGLE_UP))} gp if not. One try.`;
    return 'Free, if nobody sees. Get caught, and the stalls shut and somebody comes after you. One try.';
  },
  refuse: (v, i, a, _, h) => marketRefusal(v, h.name, a, i),
  say: (v, i) => {
    if (i === SPOTS.shelf)
      return v.stock.length ? `The shelf, ${v.stock.length} for sale` : 'The shelf, sold out';
    if (i === SPOTS.keeper) return 'Shopkeeper';
    if (i === SPOTS.scales) return `Scales, to sell on. The shopkeeper has ${v.purse} gp`;
    if (i === SPOTS.bell) return `The bell, ${bells(v.bells)} left`;
    if (i === WATCHMAN.square) return WATCHMAN.name;
    if (rivalAt(v, i)) return `${RIVAL}, after ${wantedName(v.rival.wants)}`;
    if (stallAt(i) < 0) return '';
    const ware = wareAt(v, i);
    if (!ware) return 'An empty stall';
    const seen = watched(v) === stallAt(i) ? ', watched' : '';
    return `${ware.item.name}, ${ware.price} gp. The keeper wants ${wantedName(ware.wants)}${seen}`;
  },
  intro:
    'The counter on the left buys and sells, any time. The stalls have better things, for four bells or until the rival gets there. Each hero has one turn a bell at the stalls. A keeper takes what they want at its full worth, and the rival will stop for something they like.',
  note: (v) => {
    if (!isOpen(v)) return `The stalls are shut. The counter is still open. You have ${v.gold} gp.`;
    const { target, legs, held } = v.rival;
    const look = (later: number) => v.wares[watched(v, later) ?? -1]?.item.name;
    return [
      `${bells(v.bells)} left.`,
      target == null
        ? 'The rival has gone home.'
        : held
          ? 'The rival is held up.'
          : `The rival gets to the ${v.wares[target].item.name} in ${bells(legs)}. They like ${wantedName(v.rival.wants)}.`,
      look(0) && `The watchman is on the ${look(0)}${look(1) ? `, then the ${look(1)}` : ''}.`,
      `You have ${v.gold} gp.`,
    ]
      .filter(Boolean)
      .join(' ');
  },
  // The counter serves anybody: only the stalls want a hero with a turn left.
  ready: (h, asked) =>
    asked === SPOTS.shelf || asked === SPOTS.scales || !(h as MarketHero).busy,
  hurt: 'Fire fire',
  linger: 0,
  aside: true,
  below: () => 1, // a full pack makes a long menu
  named: true,
  exits: (v) => [
    ...(isOpen(v) ? [{ action: { type: 'passBell' } as const, label: 'Next bell' }] : []),
    { action: { type: 'leaveShop' }, label: 'Leave the market' },
  ],
  others: (v) => [
    person(v, WATCHMAN.name, WATCHMAN.square, 'Guard'),
    ...(v.rival.target != null && !v.shut ? [person(v, RIVAL, v.rival.square, 'Spy')] : []),
  ],
  field: () => ({ market: true, dark: true }),
  marks: (v) => ({
    market: v,
    words: v.wares.flatMap((ware, k) =>
      wareAt(v, STALLS[k])
        ? [
            {
              square: STALLS[k] + 1 + v.width,
              wide: 1,
              text: WANTED_NAMES[ware.wants],
              color: 'bone',
            },
          ]
        : [],
    ),
  }),
  cell: (v, i) => {
    const word = (content: string) => ({
      state: litBy(v).includes(i) ? 'watched' : 'word',
      content,
    });
    if (rivalAt(v, i)) return { state: 'heard', content: RIVAL };
    if (i === SPOTS.shelf) return word('Buy');
    if (i === SPOTS.scales) return word('Sell');
    if (i === SPOTS.keeper) return word('Counter');
    if (i === SPOTS.bell) return word(`Bell ${v.bells}/${BELLS}`);
    if (i === WATCHMAN.square) return word(WATCHMAN.name);
    const ware = wareAt(v, i);
    if (ware)
      return word(i === STALLS[stallAt(i)] ? `Wants ${wantedName(ware.wants)}` : ware.item.name);
    if (trailOf(v).includes(i)) return word('· · ·');
    return { state: litBy(v).includes(i) ? 'watched' : 'bare', content: null };
  },
  tag: (_, h) => ((h as MarketHero).busy ? <b>done</b> : null),
};
