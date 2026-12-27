/**
 * A puzzle room played on a board: pick a square and the ways to try it open beside it, with who
 * goes, the odds and the cost, so the eye never has to leave the board. On the 3D board the walk,
 * the die and what comes of it play out in that order, and nothing here gives the result away
 * before the die has settled. What each room says and draws comes from its `RoomKind`
 * (`puzzleKinds`).
 *
 * @module ui/screens/PuzzleBoard
 */

import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Party } from '../../game/party/Party';
import type { GameAction } from '../../game/state/actions';
import type { BoardEvent, BoardHero } from '../../game/rooms/pressureFloor';
import { Board3D } from '../board3d/Board3D';
import { remember, savedBoard, savedLively } from '../board3d/prefs';
import type { BoardHandle, Field, Marks, Piece, Square } from '../board3d/scene';
import { figureSpec } from '../inventory/InventoryPanel';

/** What every puzzle board shows, whatever its rules. */
export interface RoomView<A extends string> {
  width: number;
  height: number;
  heroes: BoardHero<A>[];
  reach: number[];
  danger: number;
  last?: BoardEvent<A>;
}

/** One room's words and pictures. */
export interface RoomKind<A extends string, V extends RoomView<A>> {
  acts: (v: V, i: number, h: V['heroes'][number]) => readonly A[];
  /** Small free choices, shown as a row of tiles over the approaches. */
  tiles?: (
    v: V,
    i: number,
  ) => Array<{ act: A; mark: string; label: string; state?: string; note?: string; no: boolean }>;
  /** What the approach is called on square `i`. */
  name: (a: A, v: V) => string;
  /** The roll and its chance, or that there is none. */
  odds: (v: V, h: V['heroes'][number], i: number, a: A) => string;
  /** What it costs or risks. */
  price: (v: V, h: V['heroes'][number], i: number, a: A) => string;
  /** Why it cannot be done, for anyone. `free` is how many heroes can still act. */
  refuse: (v: V, i: number, a: A, free: number, h: V['heroes'][number]) => string | null;
  /** An approach so plainly right that the menu would be in the way. */
  direct?: (v: V, i: number, h: V['heroes'][number]) => A | null;
  /** Where this hero can do something, when it is not the same for everyone. */
  reach?: (h: V['heroes'][number], v: V) => number[];
  /** What is on a square, in words. */
  say: (v: V, i: number) => string;
  intro: string;
  /** What has to stay in view the whole time. */
  note?: (v: V) => string;
  /** What the danger does, in rooms that get more dangerous. */
  dangerNote?: (v: V) => string;
  /** What a hero who can do no more is doing. */
  spent?: string;
  /** Whether this hero has a turn left, in rooms where the rest can still do some things. */
  ready?: (h: V['heroes'][number], asked: number | null) => boolean;
  /** Whether this hero is lying asleep. */
  asleep?: (v: V, h: V['heroes'][number]) => boolean;
  /** How damage reads as an effect, and how long to look at a solved board before leaving it. */
  hurt: string;
  linger: number;
  field: (v: V) => Partial<Field>;
  /** `eyed` is the square being weighed up, and `act` the approach, once one is. */
  marks: (v: V, eyed: number | null, h?: V['heroes'][number], act?: A) => Partial<Marks>;
  cell: (v: V, i: number) => { state: string; content: ReactNode };
  /** What came of the last roll, when that is more than whether it was made. */
  verdict?: (v: V) => { text: string; good: boolean } | null;
  /** The ways out, in rooms with nothing to force. */
  exits?: (v: V) => Array<{ action: GameAction; label: string }>;
  /** Drawn across the whole flat board. */
  overlay?: (v: V, eyed: number | null, h?: V['heroes'][number], act?: A) => ReactNode;
  /** The marks light up only what is easy to get to, not all that can be tried. */
  sorted?: boolean;
  /** Whoever else is on the board. */
  others?: (v: V) => Piece[];
  /** Say who they are over their heads. */
  named?: boolean;
  /** Keep the menu to the edge of the 3D board: what it would do shows all over it. `far` is the
   * edge away from the square, on either board, where what is beside the square is to be read. */
  aside?: boolean | 'far';
  /** On the flat board, open the menu under this many rows: they are needed to choose by. */
  below?: (v: V) => number;
  /** Where things on a square really stand on the 3D board, when that is not its middle. */
  spot?: (v: V, i: number) => Square;
  /** Beside a hero's name on the 3D board. */
  tag?: (v: V, h: V['heroes'][number]) => ReactNode;
}

const NONE: ReadonlySet<number> = new Set();
const FORCE_OR_LEAVE: Array<{ action: GameAction; label: string }> = [
  { action: { type: 'puzzleForce' }, label: 'Run for it: plain rolls, plainer reward' },
  { action: { type: 'leavePuzzle' }, label: 'Give up' },
];

export function PuzzleBoard<A extends string, V extends RoomView<A>>({
  kind,
  view: floor,
  party,
  execute,
  log,
  children,
}: {
  kind: RoomKind<A, V>;
  view: V;
  party: Party;
  execute: (action: GameAction) => unknown;
  /** The room's own notes: held back while the board is still acting out what they say. */
  log: ReactNode;
  /** The reward, once the room is solved. */
  children?: ReactNode;
}) {
  const [board, setBoard] = useState(savedBoard);
  const [no3D, setNo3D] = useState(false);
  const flat = board === 'flat' || no3D;
  const [lively, setLively] = useState(savedLively);
  const [stage, setStage] = useState<BoardHandle | null>(null);
  const [who, setWho] = useState<string | null>(null);
  /** The square whose menu is open. */
  const [asked, setAsked] = useState<number | null>(null);
  const opener = useRef<Element | null>(null);
  const [over, setOver] = useState<number | null>(null);
  /** The approach under the pointer or focus in the menu. */
  const [act, setAct] = useState<A>();

  /* -- acting out the last event: `settled` is the floor before it, `landed` once the die is down -- */
  const n = floor.last?.n ?? 0;
  const [seen, setSeen] = useState(n);
  const [landed, setLanded] = useState(false);
  const [settled, setSettled] = useState(floor);
  const playing = lively && !flat && !!stage && seen !== n;
  if (!playing && seen !== n) setSeen(n);
  if (!playing && settled !== floor) setSettled(floor);
  if (!playing && landed) setLanded(false);

  const W = floor.width;
  const sq = (i: number): Square => ({ x: i % W, y: Math.floor(i / W) });
  const spot = (i: number) => kind.spot?.(floor, i) ?? sq(i);

  useEffect(() => {
    const e = floor.last;
    if (!playing || !e) return;
    const timers: number[] = [];
    const later = (ms: number, run: () => void) => timers.push(window.setTimeout(run, ms));
    const walk = (actor: string, path: number[]) =>
      path.length < 2 || path[0] === path[path.length - 1]
        ? 0
        : (stage.play(
            {
              kind: 'move',
              actor,
              from: sq(path[0]),
              to: sq(path[path.length - 1]),
              path: path.map(sq),
            },
            1,
          )?.total ?? 0);
    const end = floor.heroes.find((h) => h.name === e.who)!.square;
    let t = walk(e.who, e.path);
    if (e.roll) {
      const { natural } = e.roll;
      later(t, () => stage.throwDie(natural, spot(e.square), 0.75));
      t += 940; // the throw, and a breath to read it
    }
    later(t, () => {
      setLanded(true);
      if (e.damage)
        stage.play(
          {
            kind: 'save',
            who: e.who,
            ability: 'dex',
            dc: 0,
            natural: 0,
            total: 0,
            success: false,
            effect: `${kind.hurt.split(' ')[0]} (${e.damage} ${kind.hurt.split(' ')[1]})`,
          },
          1,
        );
    });
    t += 240;
    if (e.crossed)
      later(t + kind.linger, () => {
        for (const h of floor.heroes)
          if (!h.down)
            walk(h.name, [
              h.name === e.who ? e.path[e.path.length - 1] : settled.heroes.find((s) => s.name === h.name)!.square,
              h.square,
            ]);
      });
    else if (e.path[e.path.length - 1] !== end)
      later(t, () => walk(e.who, e.path.slice(e.path.lastIndexOf(end)).reverse()));
    if (e.others && !e.crossed) {
      later(t, () => e.others!.forEach((o) => walk(o.id, o.path)));
      t += Math.max(...e.others.map((o) => 135 * (o.path.length - 1)));
    }
    later(t + (e.crossed ? kind.linger + 700 : 260), () => setSeen(n));
    return () => timers.forEach(clearTimeout);
    // One event, one playback: re-renders part-way through must not start it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, n]);

  /** The board as it stands on screen. */
  const now = playing && !landed ? settled : floor;
  const heroes = playing ? settled.heroes : floor.heroes;
  const shownHp = new Map(now.heroes.map((h) => [h.name, h]));
  const last = playing && !landed ? undefined : floor.last;
  const crossed = !!floor.last?.crossed;

  const free: V['heroes'] = floor.heroes.filter((h) => !h.down && !h.holding);
  const ready = (h: V['heroes'][number]) => kind.ready?.(h, asked) ?? true;
  const hero: V['heroes'][number] | undefined = free.find((h) => h.name === who && ready(h)) ?? free.find(ready) ?? free[0];
  const reach = (hero && kind.reach?.(hero, floor)) ?? floor.reach;
  const rolling = playing && !landed && !!floor.last?.roll;
  const canTry = (i: number) => !crossed && !rolling && !!hero && reach.includes(i);
  /** The square being weighed up: its menu is open, or the pointer or focus is on it. */
  const eyed = asked ?? (over != null && canTry(over) ? over : null);
  const attempt = (i: number, a: A) => {
    close();
    setOver(null);
    execute({ type: 'puzzleTry', pcName: hero!.name, act: a, square: i } as GameAction);
  };
  /** A click on square `i`, with `id` standing on or in front of it. */
  const press = (i: number, id: string | null) => {
    if (!canTry(i) || i === asked) {
      setAsked(null);
      if (id && !canTry(i) && free.some((h) => h.name === id)) setWho(id);
      return;
    }
    const plain = kind.direct?.(floor, i, hero!);
    if (plain) attempt(i, plain);
    else {
      opener.current = document.activeElement;
      setAct(undefined);
      setAsked(i);
    }
  };
  const close = () => {
    setAsked(null);
    if (opener.current instanceof HTMLElement) opener.current.focus();
  };

  const say = (i: number) => {
    const here = heroes.filter((h) => h.square === i).map((h) => h.name);
    return [kind.say(now, i), ...here].filter(Boolean).join(', ');
  };
  const tiles = asked != null ? kind.tiles?.(floor, asked) : undefined;
  const refused = (a: A) => kind.refuse(floor, asked!, a, free.length, hero!);
  /** Focus has to land inside the menu, or Escape cannot close it. */
  const first = hero && asked != null ? kind.acts(floor, asked, hero).find((a) => !refused(a)) : undefined;
  const menu = hero && asked != null && canTry(asked) && (
    <div
      className="gt-platemenu"
      role="dialog"
      aria-label={`Row ${sq(asked).y + 1}, column ${sq(asked).x + 1}. ${say(asked)}`}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        close();
      }}
    >
      <div className="gt-platemenu__who" role="group" aria-label="Who goes">
        {free.map((h) => (
          <button
            key={h.name}
            className="gt-tool"
            aria-pressed={h.name === hero.name}
            disabled={!ready(h)}
            autoFocus={h.name === hero.name && !first && !tiles?.some((t) => !t.no)}
            onClick={() => setWho(h.name)}
          >
            {h.name}
          </button>
        ))}
      </div>
      {!!tiles?.length && (
        <div className="gt-platemenu__tiles" role="group" aria-label="Set it to">
          {tiles.map((t) => (
            <button
              key={`${asked}${t.act}`}
              className="gt-tool"
              data-state={t.state}
              aria-label={t.note ? `${t.label}, ${t.note}` : t.label}
              title={t.label}
              autoFocus={t.act === tiles.find((o) => !o.no)?.act}
              disabled={t.no}
              onClick={() => attempt(asked, t.act)}
            >
              <span aria-hidden="true">{t.mark}</span>
              <small aria-hidden="true">{t.note}</small>
            </button>
          ))}
        </div>
      )}
      {kind.acts(floor, asked, hero).map((a) => {
        const no = refused(a);
        return (
          <button
            key={`${asked}${a}`}
            className="gt-choice"
            autoFocus={a === first && !tiles?.some((t) => !t.no)}
            disabled={!!no}
            onClick={() => attempt(asked, a)}
            onFocus={() => setAct(a)}
            onPointerEnter={() => setAct(a)}
          >
            <span className="gt-choice__name">
              {kind.name(a, floor)}
              <small>{kind.odds(floor, hero, asked, a)}</small>
            </span>
            <span className="gt-choice__desc">{no ?? kind.price(floor, hero, asked, a)}</span>
          </button>
        );
      })}
    </div>
  );
  // What just happened, said where it happened. The full account is in the line over the board.
  const came = last && kind.verdict?.(floor);
  const verdict = asked == null && last && !crossed && (last.roll || last.damage > 0) && (
    <p key={last.n} className="gt-verdict" data-good={came?.good ?? last.roll?.success} aria-hidden="true">
      {came ? came.text : last.roll!.success ? 'Made it' : last.damage ? `Failed, ${last.damage} damage` : 'Failed'}
    </p>
  );
  const pinned = menu
    ? { square: flat ? sq(asked!) : spot(asked!), content: menu, aside: kind.aside }
    : verdict
      ? { square: flat ? sq(last!.square) : spot(last!.square), content: verdict }
      : null;

  const pinnedRow = pinned?.square.y ?? 0;

  const marks = kind.marks(now, eyed, hero, asked != null ? act : undefined);
  return (
    <div className="gt-combat gt-floorroom" data-board={flat ? 'flat' : '3d'}>
      <div className="gt-combathead">
        <div className="gt-floorsay" role="status">
          {last?.roll && (
            <strong data-good={last.roll.success}>
              {last.who} rolled {last.roll.natural}. {last.roll.skill} {last.roll.total} against{' '}
              {last.roll.dc}: {last.roll.success ? 'made it' : 'failed'}.
            </strong>
          )}
          {playing && !landed && (floor.last!.roll || floor.last!.path.length > 1) ? <p>{floor.last!.who} moves…</p> : last ? log : <p>{kind.intro}</p>}
          {kind.note && !crossed && <p className="gt-floornote">{kind.note(now)}</p>}
          {last && !crossed && floor.danger > 0 && kind.dangerNote && (
            <p className="gt-floorprice">
              Danger {floor.danger}: {kind.dangerNote(floor)}
            </p>
          )}
        </div>
        <button
          className="gt-tool gt-boardswitch"
          disabled={no3D}
          onClick={() => {
            const next = flat ? '3d' : 'flat';
            setBoard(next);
            remember('gt-board', next);
          }}
        >
          {no3D ? '3D board needs WebGL' : flat ? 'Switch to 3D board' : 'Switch to flat board'}
        </button>
      </div>

      <div className="gt-floorstage">
        {flat ? (
          <div
            className="gt-board gt-floor"
            style={{
              gridTemplateColumns: `repeat(${W}, 1fr)`,
              // Squarer boards stay short enough to see whole.
              ['--wide' as string]: W / floor.height,
            }}
          >
            {Array.from({ length: W * floor.height }, (_, i) => {
              const { state, content } = kind.cell(now, i);
              const here = heroes.filter((h) => h.square === i);
              return (
                <button
                  key={i}
                  className="gt-floor__plate"
                  data-state={state}
                  // Nothing here to say or do: not worth a stop on the way.
                  tabIndex={canTry(i) || say(i) ? undefined : -1}
                  data-reach={canTry(i)}
                  // Something can be done there, but not what is lit up as easy.
                  data-faint={canTry(i) && kind.sorted && !marks.reach?.has(i)}
                  data-roll={canTry(i) && marks.provoke?.has(i)}
                  aria-label={`Row ${sq(i).y + 1}, column ${sq(i).x + 1}. ${say(i)}`}
                  aria-disabled={
                    !canTry(i) && !here.some((h) => free.some((x) => x.name === h.name))
                  }
                  aria-haspopup={canTry(i) ? 'dialog' : undefined}
                  onClick={() => press(i, here[0]?.name ?? null)}
                  onPointerEnter={() => setOver(i)}
                  onPointerLeave={() => setOver(null)}
                  onFocus={() => setOver(i)}
                  onBlur={() => setOver(null)}
                >
                  <span>{content}</span>
                  {here.map((h) => (
                    <small key={h.name} data-active={h.name === hero?.name}>
                      {h.name.slice(0, 5)}
                    </small>
                  ))}
                </button>
              );
            })}
            {kind.overlay?.(now, eyed, hero, asked != null ? act : undefined)}
            {pinned && (
              <div
                className="gt-pinned"
                // On a short screen the board is shorter than the menu: slide it up into view.
                ref={(el) => {
                  if (!el) return;
                  el.style.translate = 'none';
                  const room = el.closest('main')?.getBoundingClientRect().bottom ?? Infinity;
                  const over = el.getBoundingClientRect().bottom - room;
                  if (over > 0) el.style.translate = `0 ${-over}px`;
                }}
                data-below={pinnedRow < floor.height / 2 || (!!menu && !!kind.below)}
                style={{
                  left: `clamp(${menu ? 136 : 80}px, ${menu && kind.aside === 'far' ? 100 : ((pinned.square.x + 0.5) / W) * 100}%, 100% - ${menu ? 136 : 80}px)`,
                  top: `${((menu && kind.below ? kind.below(floor) : pinnedRow + (pinnedRow < floor.height / 2 ? 1 : 0)) / floor.height) * 100}%`,
                }}
              >
                {pinned.content}
              </div>
            )}
          </div>
        ) : (
          <Board3D
            field={{
              width: W,
              height: floor.height,
              walls: [],
              difficult: [],
              halfCover: [],
              hazards: [],
              ...kind.field(floor),
            }}
            pieces={[
              ...heroes.map((h): Piece => ({
                id: h.name,
                side: 'party',
                ...sq(h.square),
                size: 1,
                down: h.down,
                asleep: kind.asleep?.(floor, h),
                model: { hero: figureSpec(party.members.find((m) => m.name === h.name)!) },
              })),
              ...(kind.others?.(playing ? settled : floor) ?? []),
            ]}
            marks={{
              reach: (playing && !landed) || crossed ? NONE : new Set(reach.filter(canTry)),
              provoke: NONE,
              route: [],
              threat: NONE,
              danger: NONE,
              zone: NONE,
              aim: null,
              cursor: eyed != null ? sq(eyed) : null,
              active: playing ? floor.last?.who : hero?.name,
              targets: new Set(),
              locked: null,
              ...marks,
            }}
            chip={null}
            pinned={pinned}
            // No aiming: one tap opens the menu, and the menu is what confirms.
            aiming={null}
            plate={(id) => {
              const h = shownHp.get(id);
              if (!h)
                return kind.named ? (
                  <div className="gt-plate__body" data-side="monsters">
                    <span className="gt-plate__name">{id}</span>
                  </div>
                ) : undefined;
              return (
                <div
                  className="gt-plate__body"
                  data-side="party"
                  data-active={id === (playing ? floor.last?.who : hero?.name)}
                  data-down={h.down}
                  aria-label={`${id}, ${h.hp} of ${h.maxHp} hit points${h.holding && kind.spent ? `, ${kind.spent}` : ''}`}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter' && e.key !== ' ') return;
                    e.preventDefault();
                    setWho(id);
                  }}
                  // Assistive tech only: pointers go through to the plate behind.
                  onClick={() => setWho(id)}
                >
                  <span className="gt-floortag">
                    <span className="gt-plate__name">{id}</span>
                    {kind.tag?.(now, h)}
                  </span>
                  {!h.down && (
                    <span className="gt-plate__hp">
                      <span style={{ width: `${(h.hp / Math.max(1, h.maxHp)) * 100}%` }} />
                    </span>
                  )}
                </div>
              );
            }}
            describe={(s) => (s ? say(s.y * W + s.x) : '')}
            onPoint={(s) => setOver(s && s.y * W + s.x)}
            onAct={(s, id) => press(s.y * W + s.x, id)}
            onHoverFoe={() => {}}
            onFail={() => setNo3D(true)}
            playing={playing}
            onSkip={() => {
              setSeen(n);
              return !rolling; // a click during the throw only hurries it: the result comes first
            }}
            onReady={setStage}
            lively={lively}
            onLively={(on) => {
              setLively(on);
              remember('gt-lively', on ? '1' : '0');
            }}
          />
        )}

        {crossed && !playing && <div className="gt-floorprize">{children}</div>}
      </div>
      {!crossed && (
        <div className="gt-floorexit">
          {(kind.exits?.(floor) ?? FORCE_OR_LEAVE).map(({ action, label }) => (
            <button
              key={label}
              className="gt-tool"
              disabled={playing}
              onClick={() => execute(action)}
            >
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
