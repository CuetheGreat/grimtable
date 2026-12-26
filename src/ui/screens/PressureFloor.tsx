/**
 * The Pressure Floor: pick a plate and the ways to try it open beside it, with who goes, the odds
 * and the cost, so the eye never has to leave the board. On the 3D board the walk, the die and what comes of it play
 * out in that order, and nothing here gives the result away before the die has settled.
 *
 * @module ui/screens/PressureFloor
 */

import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Party } from '../../game/party/Party';
import type { GameAction } from '../../game/state/actions';
import {
  PLATE_CHECK,
  spikePct,
  type FloorHeroView,
  type FloorView,
  type PlateAct,
} from '../../game/rooms/pressureFloor';
import { Board3D } from '../board3d/Board3D';
import { remember, savedBoard, savedLively } from '../board3d/prefs';
import type { BoardHandle, Square } from '../board3d/scene';
import { figureSpec } from '../inventory/InventoryPanel';

const APPROACH: Record<PlateAct, string> = {
  step: 'Step on it',
  brace: 'Pin it down',
  study: 'Study it',
};
const NONE: ReadonlySet<number> = new Set();

export function PressureFloor({
  floor,
  party,
  execute,
  log,
  children,
}: {
  floor: FloorView;
  party: Party;
  execute: (action: GameAction) => unknown;
  /** The room's own notes: held back while the board is still acting out what they say. */
  log: ReactNode;
  /** The reward, once the floor is crossed. */
  children?: ReactNode;
}) {
  const [board, setBoard] = useState(savedBoard);
  const [no3D, setNo3D] = useState(false);
  const flat = board === 'flat' || no3D;
  const [lively, setLively] = useState(savedLively);
  const [stage, setStage] = useState<BoardHandle | null>(null);
  const [who, setWho] = useState<string | null>(null);
  /** The plate whose menu is open. */
  const [asked, setAsked] = useState<number | null>(null);
  const opener = useRef<Element | null>(null);
  const [over, setOver] = useState<number | null>(null);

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

  useEffect(() => {
    const e = floor.last;
    if (!playing || !e) return;
    const timers: number[] = [];
    const later = (ms: number, run: () => void) => timers.push(window.setTimeout(run, ms));
    const walk = (actor: string, path: number[]) =>
      path.length < 2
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
      later(t, () => stage.throwDie(natural, sq(e.square), 0.75));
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
            effect: `Spikes (${e.damage} piercing)`,
          },
          1,
        );
    });
    t += 240;
    if (e.crossed)
      later(t, () => {
        for (const h of floor.heroes)
          if (!h.down)
            walk(h.name, [
              h.name === e.who ? e.square : settled.heroes.find((s) => s.name === h.name)!.square,
              h.square,
            ]);
      });
    else if (e.path[e.path.length - 1] !== end) later(t, () => walk(e.who, [...e.path].reverse()));
    later(t + (e.crossed ? 700 : 260), () => setSeen(n));
    return () => timers.forEach(clearTimeout);
    // One event, one playback: re-renders part-way through must not start it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, n]);

  const plates = playing && !landed ? settled.plates : floor.plates;
  const heroes = playing ? settled.heroes : floor.heroes;
  const shownHp = new Map((playing && !landed ? settled : floor).heroes.map((h) => [h.name, h]));
  const last = playing && !landed ? undefined : floor.last;
  const crossed = !!floor.last?.crossed;

  const free = floor.heroes.filter((h) => !h.down && !h.holding);
  const hero = free.find((h) => h.name === who) ?? free[0];
  const mayBrace = free.length > 1;
  const rolling = playing && !landed && !!floor.last?.roll;
  const canTry = (i: number) => !crossed && !rolling && !!hero && floor.reach.includes(i);
  const may = (i: number, a: PlateAct) =>
    a === 'brace'
      ? mayBrace
      : a === 'step' || (floor.plates[i].state === 'hidden' && !floor.studied.includes(i));
  const attempt = (i: number, a: PlateAct) => {
    setAsked(null);
    setOver(null);
    execute({ type: 'puzzleTry', pcName: hero.name, act: a, square: i });
  };
  /** A click on plate `i`, with `id` standing on or in front of it. */
  const press = (i: number, id: string | null) => {
    if (!canTry(i) || i === asked) {
      setAsked(null);
      if (id && !canTry(i) && free.some((h) => h.name === id)) setWho(id);
    } else if (floor.plates[i].state === 'safe') attempt(i, 'step');
    else {
      opener.current = document.activeElement;
      setAsked(i);
    }
  };
  const close = () => {
    setAsked(null);
    if (opener.current instanceof HTMLElement) opener.current.focus();
  };

  const say = (i: number) => {
    const { state, traps } = floor.plates[i];
    const here = heroes.filter((h) => h.square === i).map((h) => h.name);
    const what = {
      hidden: floor.studied.includes(i) ? 'Untouched plate, already studied' : 'Untouched plate',
      safe: 'Known to be solid',
      trap: 'Known trap',
      open: `Solid. ${traps} ${traps === 1 ? 'trap touches' : 'traps touch'} it`,
      held: `Trap, held down. ${traps} ${traps === 1 ? 'trap touches' : 'traps touch'} it`,
      sprung: 'Sprung trap',
      broken: 'Fallen away',
    }[state];
    return [what, ...here].join(', ');
  };
  const price = (h: FloorHeroView, i: number, a: PlateAct) =>
    ({
      step:
        floor.plates[i].state === 'trap'
          ? `It is a trap: leap clear or take ${h.spikes} damage.`
          : `Free if solid. If a trap, leap clear or take ${h.spikes} damage.`,
      brace: !mayBrace
        ? 'Somebody has to be left to cross.'
        : `If a trap, ${h.name} holds it and stays there, or takes ${h.spikes} damage.`,
      study: floor.studied.includes(i)
        ? 'Already studied. Nothing more to learn.'
        : floor.plates[i].state === 'hidden'
          ? `Learn what it is, or take ${h.dart} damage.`
          : 'You already know what it is.',
    })[a];

  const menu = asked != null && canTry(asked) && (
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
            onClick={() => setWho(h.name)}
          >
            {h.name}
          </button>
        ))}
      </div>
      {(['step', 'brace', 'study'] as const).map((a, k) => (
        <button
          key={`${asked}${a}`}
          className="gt-choice"
          autoFocus={k === 0}
          disabled={!may(asked, a)}
          onClick={() => attempt(asked, a)}
        >
          <span className="gt-choice__name">
            {APPROACH[a]}
            <small>
              {PLATE_CHECK[a].skill} {hero.odds[a]}%
            </small>
          </span>
          <span className="gt-choice__desc">{price(hero, asked, a)}</span>
        </button>
      ))}
    </div>
  );
  // What just happened, said where it happened. The full account is in the line over the board.
  const verdict = asked == null && last && !crossed && (last.roll || last.damage > 0) && (
    <p key={last.n} className="gt-verdict" data-good={last.roll?.success} aria-hidden="true">
      {last.roll!.success ? 'Made it' : `Failed, ${last.damage} damage`}
    </p>
  );
  const pinned = menu
    ? { square: sq(asked!), content: menu }
    : verdict
      ? { square: sq(last!.square), content: verdict }
      : null;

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
          {playing && !landed ? (
            <p>{floor.last!.who} moves…</p>
          ) : last ? (
            log
          ) : (
            <p>
              Reach the far ledge. A number is how many traps touch that plate, corners included.
              Pick a plate to try it.
            </p>
          )}
          {last && !crossed && floor.danger > 0 && (
            <p className="gt-floorprice">
              Danger {floor.danger}: spikes now take {spikePct(floor.danger)}% of a hero's hit
              points.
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
          <div className="gt-board gt-floor" style={{ gridTemplateColumns: `repeat(${W}, 1fr)` }}>
            {floor.plates.map(({ state, traps }, i) => {
              const here = heroes.filter((h) => h.square === i);
              return (
                <button
                  key={i}
                  className="gt-floor__plate"
                  data-state={state}
                  data-reach={canTry(i)}
                  aria-label={`Row ${sq(i).y + 1}, column ${sq(i).x + 1}. ${say(i)}`}
                  aria-disabled={
                    !canTry(i) && !here.some((h) => free.some((x) => x.name === h.name))
                  }
                  aria-haspopup={canTry(i) ? 'dialog' : undefined}
                  onClick={() => press(i, here[0]?.name ?? null)}
                >
                  <span>
                    {traps ??
                      (state === 'trap' || state === 'sprung' ? '✕' : state === 'safe' ? '✓' : '')}
                  </span>
                  {here.map((h) => (
                    <small key={h.name} data-active={h.name === hero?.name}>
                      {h.name.slice(0, 5)}
                    </small>
                  ))}
                </button>
              );
            })}
            {pinned && (
              <div
                className="gt-pinned"
                data-below={pinned.square.y < floor.height / 2}
                style={{
                  left: `clamp(${menu ? 136 : 80}px, ${((pinned.square.x + 0.5) / W) * 100}%, 100% - ${menu ? 136 : 80}px)`,
                  top: `${((pinned.square.y + (pinned.square.y < floor.height / 2 ? 1 : 0)) / floor.height) * 100}%`,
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
              plated: true,
            }}
            pieces={heroes.map((h) => ({
              id: h.name,
              side: 'party',
              ...sq(h.square),
              size: 1,
              down: h.down,
              model: { hero: figureSpec(party.members.find((m) => m.name === h.name)!) },
            }))}
            marks={{
              reach: (playing && !landed) || crossed ? NONE : new Set(floor.reach.filter(canTry)),
              provoke: NONE,
              route: [],
              threat: NONE,
              danger: NONE,
              zone: NONE,
              aim: null,
              cursor: asked != null ? sq(asked) : over != null && canTry(over) ? sq(over) : null,
              active: playing ? floor.last?.who : hero?.name,
              targets: new Set(),
              locked: null,
              plates,
            }}
            chip={null}
            pinned={pinned}
            // No aiming: one tap opens the menu, and the menu is what confirms.
            aiming={null}
            plate={(id) => {
              const h = shownHp.get(id);
              return (
                h && (
                  <div
                    className="gt-plate__body"
                    data-side="party"
                    data-active={id === (playing ? floor.last?.who : hero?.name)}
                    data-down={h.down}
                    aria-label={`${id}, ${h.hp} of ${h.maxHp} hit points${h.holding ? ', holding a plate' : ''}`}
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
                      {/* the figure stands on its own number */}
                      <b>{plates[h.square].traps}</b>
                    </span>
                    {!h.down && (
                      <span className="gt-plate__hp">
                        <span style={{ width: `${(h.hp / Math.max(1, h.maxHp)) * 100}%` }} />
                      </span>
                    )}
                  </div>
                )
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
          <button
            className="gt-tool"
            disabled={playing}
            onClick={() => execute({ type: 'puzzleForce' })}
          >
            Run for it: plain rolls, plainer reward
          </button>
          <button
            className="gt-tool"
            disabled={playing}
            onClick={() => execute({ type: 'leavePuzzle' })}
          >
            Give up
          </button>
        </div>
      )}
    </div>
  );
}
