/**
 * The angled 3D combat board. CombatView owns every rule and highlight; this shows them, says
 * which square or creature the pointer is on, and keeps each creature's HTML plate (name, hit
 * points, intent, floating numbers) over its head. three.js loads on first use.
 *
 * Mouse: point and click, drag to slide, wheel to zoom. Touch: the first tap aims, a second tap
 * on the same square confirms, but a creature answers at once; drag to slide once zoomed in, pinch
 * to zoom. Creatures are also buttons, so Tab and Enter work as they do on the flat board.
 *
 * @module ui/board3d/Board3D
 */

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from 'react';
import type { BoardHandle, Field, Marks, Piece, Square } from './scene';

const DRAG_PX = 6;

export function Board3D({
  field,
  pieces,
  marks,
  chip,
  pinned = null,
  aiming,
  plate,
  describe,
  onPoint,
  onAct,
  onHoverFoe,
  onFail,
  playing,
  onSkip,
  onReady,
  lively,
  onLively,
}: {
  field: Field;
  pieces: Piece[];
  marks: Marks;
  /** The running cost of the hovered route, pinned to its last square. */
  chip: { square: Square; text: string } | null;
  /**
   * Anything to show at a square, kept inside the board: a menu, a result.
   * `aside` keeps it to the edge of the board instead of close by; `far`, to the other edge.
   */
  pinned?: { square: Square; content: ReactNode; aside?: boolean | 'far' } | null;
  /** 'square' reads the floor; 'walk' does too, but whoever stands in front of it comes first. */
  aiming: 'walk' | 'square' | null;
  plate: (id: string) => ReactNode;
  describe: (square: Square | null, id: string | null) => string;
  onPoint: (square: Square | null) => void;
  /** `id` is whoever the pointer is over, which may be somebody standing in front of the square. */
  onAct: (square: Square, id: string | null) => void;
  onHoverFoe: (id: string | null) => void;
  /** No WebGL, a lost context, or the module did not load: the caller shows the flat board. */
  onFail: () => void;
  /** Events are still being acted out: a click on the board skips to the end instead of acting. */
  playing: boolean;
  /** Return true to let the click that skipped count as a click on the board as well. */
  onSkip: () => boolean | void;
  /** The board, once it is up, for acting events out; null when it goes away. */
  onReady: (board: BoardHandle | null) => void;
  lively: boolean;
  onLively: (on: boolean) => void;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const plates = useRef(new Map<string, HTMLDivElement>());
  const chipRef = useRef<HTMLSpanElement>(null);
  const pinnedRef = useRef<HTMLDivElement>(null);
  const repin = useRef(() => {});
  const [board, setBoard] = useState<BoardHandle | null>(null);
  const [zoomed, setZoomed] = useState(false);
  // What the draw callback reads. A layout effect, declared first, so it is fresh before the
  // effects below run: a menu opened on a still board is placed from it.
  const latest = useRef({ pieces, marks, chip, pinned, onFail, onReady });
  useLayoutEffect(() => {
    latest.current = { pieces, marks, chip, pinned, onFail, onReady };
  });

  // The walls and hazards are fixed for a fight, so a new field means a new scene.
  const fieldKey = JSON.stringify(field);
  useEffect(() => {
    let handle: BoardHandle | null = null;
    let gone = false;
    const canvas = canvasRef.current!;
    const pin = () => {
      if (!handle) return;
      // Nearest first; a label that would cover one already placed moves up clear of it.
      const placed: Array<{ x: number; y: number; w: number; h: number }> = [];
      const spots = latest.current.pieces
        .map((p) => ({
          el: plates.current.get(p.id),
          ...handle!.overhead(p.id),
        }))
        .sort((a, b) => b.y - a.y);
      for (const { el, x, y: head } of spots) {
        const body = el?.firstElementChild as HTMLElement | null | undefined;
        if (!el || !body) continue;
        const [w, h] = [body.offsetWidth, body.offsetHeight];
        let y = head;
        for (const o of placed)
          if (Math.abs(o.x - x) < (o.w + w) / 2 && y > o.y - o.h && y - h < o.y) y = o.y - o.h - 2;
        placed.push({ x, y, w, h });
        el.style.transform = `translate(${x}px, ${y}px)`;
        el.style.setProperty('--stem', `${head - y}px`);
        el.style.visibility = 'visible';
      }
      const c = latest.current.chip;
      if (c && chipRef.current) {
        const s = handle.project(c.square.x + 0.5, c.square.y + 0.5, 0);
        chipRef.current.style.transform = `translate(${s.x}px, ${s.y}px) translate(-50%, -130%)`;
      }
      const box = pinnedRef.current;
      const spot = latest.current.pinned?.square;
      if (box && spot) {
        const s = handle.project(spot.x + 0.5, spot.y + 0.5, 0);
        const [w, h] = [box.offsetWidth, box.offsetHeight];
        const keep = (v: number, max: number) => Math.max(6, Math.min(max - 6, v));
        // Beside the square where there is room, so the square itself stays in view.
        const gap = canvas.clientWidth / 14;
        const right = s.x + gap + w < canvas.clientWidth;
        const left = s.x - gap - w > 0;
        const [cw, ch] = [canvas.clientWidth, canvas.clientHeight];
        const wide = cw > w * 2.2;
        const aside = latest.current.pinned?.aside;
        let x = right
          ? s.x + gap
          : left
            ? s.x - gap - w
            : keep(s.x - w / 2, canvas.clientWidth - w);
        let y =
          right || left
            ? s.y - h / 2
            : s.y + 30 + h < canvas.clientHeight
              ? s.y + 30
              : s.y - 30 - h;
        // To the near side where the board is wide; over or under the square where it is not.
        if (aside && wide) x = s.x > cw / 2 !== (aside === 'far') ? cw - w - 6 : 6;
        else if (aside) y = s.y > ch / 2 ? 0 : ch;
        box.style.transform = `translate(${x}px, ${keep(y, canvas.clientHeight - h)}px)`;
        box.style.opacity = '1';
      }
      setZoomed(handle.zoomed());
    };
    repin.current = pin;
    const fail = () => !gone && latest.current.onFail();
    import('./scene')
      .then(async (m) => {
        const kit = await m.loadKit();
        if (gone) return;
        handle = m.mountBoard(canvas, JSON.parse(fieldKey) as Field, kit, pin, fail);
        setBoard(handle);
        latest.current.onReady(handle);
      })
      .catch(fail);
    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => handle?.resize());
    observer?.observe(canvas);
    // React listens for wheel passively, and this one has to stop the page scrolling: always, even
    // with nothing left to zoom, or the end of one long scroll would move the page.
    const wheel = (e: WheelEvent) => {
      if ((e.target as Element).closest('.gt-pinned')) return; // a long menu scrolls itself
      e.preventDefault();
      handle?.zoom(Math.exp(-e.deltaY * 0.002), e.clientX, e.clientY);
    };
    canvas.parentElement!.addEventListener('wheel', wheel, { passive: false });
    const box = canvas.parentElement!;
    return () => {
      gone = true;
      observer?.disconnect();
      box.removeEventListener('wheel', wheel);
      handle?.dispose();
      setBoard(null);
      latest.current.onReady(null);
    };
  }, [fieldKey]);

  // Before the pieces, so a skip puts everyone straight where they belong.
  useEffect(() => board?.setLively(playing), [board, playing]);
  const piecesKey = JSON.stringify(pieces);
  useEffect(() => board?.setPieces(JSON.parse(piecesKey) as Piece[]), [board, piecesKey]);
  // Sets do not stringify, so spell the marks out to tell a real change from a re-render.
  const marksKey = JSON.stringify(marks, (_, v: unknown) => (v instanceof Set ? [...v] : v));
  useEffect(() => board?.setMarks(latest.current.marks), [board, marksKey]);

  // A new or resized pinned box has to be placed even when nothing in the scene changed.
  useLayoutEffect(() => repin.current());

  /* -- pointer -- */
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const dragged = useRef(false);
  const pressed = useRef<{ x: number; y: number } | null>(null);
  const lastTap = useRef<string | null>(null);

  const read = (e: { clientX: number; clientY: number; target: EventTarget }) => {
    if (!board) return null;
    const hit = board.pick(e.clientX, e.clientY);
    // A creature's label counts as the creature.
    const label = (e.target as Element).closest<HTMLElement>('[data-piece]')?.dataset.piece;
    const over = pieces.find((p) => p.id === (label ?? hit.id));
    const square = aiming === 'walk' && over && !over.down ? { x: over.x, y: over.y } : hit.square;
    return { square, over };
  };
  const point = (e: PointerEvent) => {
    const r = read(e);
    if (!r) return;
    onPoint(r.square);
    onHoverFoe(r.over?.side === 'monsters' ? r.over.id : null);
    if (wrap.current) wrap.current.title = describe(r.square, r.over?.id ?? null);
  };

  const view = (label: string, glyph: string, act: () => void) => (
    <button className="gt-tool" aria-label={label} title={label} disabled={!board} onClick={act}>
      {glyph}
    </button>
  );

  return (
    <div className="gt-board gt-board3d">
      <div
        ref={wrap}
        className="gt-board3d__stage"
        style={{
          cursor: aiming === 'square' ? 'crosshair' : undefined,
          touchAction: zoomed ? 'none' : 'pan-y',
        }}
        onPointerDown={(e) => {
          fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          pressed.current = { x: e.clientX, y: e.clientY };
          if (fingers.current.size === 1) dragged.current = false;
        }}
        onPointerMove={(e) => {
          const was = fingers.current.get(e.pointerId);
          if (!was) return point(e);
          const now = { x: e.clientX, y: e.clientY };
          const other = [...fingers.current].find(([id]) => id !== e.pointerId)?.[1];
          const from = pressed.current!;
          if (!dragged.current && !other && Math.hypot(now.x - from.x, now.y - from.y) < DRAG_PX)
            return;
          if (!dragged.current) e.currentTarget.setPointerCapture(e.pointerId);
          dragged.current = true;
          fingers.current.set(e.pointerId, now);
          if (other) {
            const gap = (p: { x: number; y: number }) => Math.hypot(p.x - other.x, p.y - other.y);
            board?.zoom(
              gap(now) / Math.max(1, gap(was)),
              (now.x + other.x) / 2,
              (now.y + other.y) / 2,
            );
          } else board?.pan(was.x, was.y, now.x, now.y);
        }}
        onPointerUp={(e) => fingers.current.delete(e.pointerId)}
        onPointerCancel={(e) => fingers.current.delete(e.pointerId)}
        onPointerLeave={(e) => {
          fingers.current.delete(e.pointerId);
          // A finger lifting is not the pointer going away: the aim it set has to stay.
          if (e.pointerType === 'touch') return;
          onPoint(null);
          onHoverFoe(null);
        }}
        onClick={(e) => {
          if (dragged.current) return;
          if (playing && !onSkip()) return;
          const r = read(e);
          if (!r) return;
          const touch = (e.nativeEvent as globalThis.PointerEvent).pointerType === 'touch';
          const here = r.square && `${r.square.x},${r.square.y}`;
          if (touch) {
            onPoint(r.square);
            onHoverFoe(r.over?.side === 'monsters' ? r.over.id : null);
            const again = lastTap.current === here;
            lastTap.current = here;
            const someone = aiming === 'walk' && r.over && !r.over.down;
            if (aiming && !again && !someone) return;
            lastTap.current = null;
          }
          const at = r.square ?? r.over;
          if (at) onAct({ x: at.x, y: at.y }, r.over?.id ?? null);
        }}
      >
        <canvas ref={canvasRef} aria-hidden="true" />
        {board &&
          pieces.map((p) => (
            <div
              key={p.id}
              className="gt-plate"
              data-piece={p.id}
              ref={(el) => {
                if (el) plates.current.set(p.id, el);
                else plates.current.delete(p.id);
              }}
            >
              {plate(p.id)}
            </div>
          ))}
        {chip && (
          <span ref={chipRef} className="gt-board3d__cost">
            {chip.text}
          </span>
        )}
        {board && pinned && (
          <div
            ref={pinnedRef}
            className="gt-pinned"
            // The board must not take these for its own clicks and drags.
            onPointerDown={(e) => e.stopPropagation()}
            onPointerMove={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            {pinned.content}
          </div>
        )}
        {!board && <p className="gt-board3d__wait">Setting out the board…</p>}
      </div>
      {playing && (
        <button className="gt-chip gt-board3d__skip" onClick={onSkip}>
          Skip
        </button>
      )}
      <div className="gt-board3d__view" role="group" aria-label="View">
        {view('Turn left', '↺', () => board?.turn(-1))}
        {view('Turn right', '↻', () => board?.turn(1))}
        {view('Zoom in', '+', () => board?.zoom(1.35))}
        {view('Zoom out', '−', () => board?.zoom(1 / 1.35))}
        {view('Whole board', '⤢', () => board?.reset())}
        <button className="gt-tool" onClick={() => onLively(!lively)}>
          {lively ? 'Animation on' : 'Animation off'}
        </button>
      </div>
    </div>
  );
}
