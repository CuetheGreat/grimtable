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
import type { RoomKind } from './PuzzleBoard';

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
