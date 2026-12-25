/**
 * The combat board as an angled tabletop: a stone slab, standing walls and props, and a miniature
 * per combatant. One unit is one 5-ft square; square (x, y) spans x..x+1, z = y..y+1.
 *
 * The floor and every highlight on it (reach, route, threat, danger, spell area, rings) are
 * painted into a single canvas texture, so the 3D board shows exactly what the flat one does.
 * Where the ground has height, squares become blocks and the paint is laid over their tops.
 * Loaded on demand by Board3D. Draws only when something changes; there is no idle loop.
 *
 * @module ui/board3d/scene
 */

import {
  Box3,
  BoxGeometry,
  CanvasTexture,
  Color,
  ConeGeometry,
  DirectionalLight,
  Group,
  HemisphereLight,
  IcosahedronGeometry,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  Plane,
  Raycaster,
  Scene,
  SphereGeometry,
  SRGBColorSpace,
  TorusGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
  type MeshToonMaterial,
  type Object3D,
} from 'three';
import type { CombatEvent } from '../../game/combat/events';
import type { HazardKind } from '../../game/combat/hazards';
import type { FloorView } from '../../game/rooms/pressureFloor';
import type { CreatureLook } from '../../game/state/GameStateManager';
import {
  at,
  buildFigure,
  discard,
  INK,
  paint,
  piece,
  put,
  type FigureSpec,
} from '../inventory/figure';
import { bake } from './bake';
import { makeEffects, styleOf } from './effects';
import { buildGround, LIFT } from './ground';
import { buildMonster } from './monsters';
import { buildDie } from './die';
import { hpLoss } from './playback';
import { makePlates, TREAD } from './plates';

export interface Square {
  x: number;
  y: number;
}
export interface Field {
  width: number;
  height: number;
  walls: number[];
  difficult: number[];
  halfCover: number[];
  hazards: Array<{ index: number; kind: HazardKind }>;
  /** Ground height per square, in 5-ft steps; absent when flat. */
  elevation?: number[];
  /** The ground is loose plates: `Marks.plates` says how each one stands. */
  plated?: boolean;
}
export interface Piece {
  id: string;
  side: 'party' | 'monsters';
  x: number;
  y: number;
  size: number;
  down: boolean;
  model: { hero: FigureSpec } | { creature: CreatureLook };
}
/** Everything drawn on the floor, by square index (`y * width + x`). */
export interface Marks {
  reach: ReadonlySet<number>;
  provoke: ReadonlySet<number>;
  /** The hovered route, start square included. */
  route: Square[];
  threat: ReadonlySet<number>;
  danger: ReadonlySet<number>;
  zone: ReadonlySet<number>;
  /** The spell area being placed, and whether it may go there. */
  aim: { squares: Square[]; legal: boolean } | null;
  /** The square under the pointer, while aiming. */
  cursor: Square | null;
  active?: string;
  targets: ReadonlySet<string>;
  locked: string | null;
  plates?: FloorView['plates'];
}
export interface Pick {
  square: Square | null;
  id: string | null;
}
export interface BoardHandle {
  setPieces: (pieces: Piece[]) => void;
  setMarks: (marks: Marks) => void;
  /** With `only`, creatures not in it are looked straight through. */
  pick: (clientX: number, clientY: number, only?: ReadonlySet<string>) => Pick;
  /** Canvas pixels for a point `height` above the ground at a (fractional) board position. */
  project: (x: number, y: number, height: number) => { x: number; y: number };
  /** Canvas pixels just over a piece's head, wherever it has got to. */
  overhead: (id: string) => { x: number; y: number };
  /**
   * Act an event out. `impact` is when it lands (show the number then), `total` when the next may
   * start, both in ms. Null when there is nothing to see. `pace` below 1 is faster.
   */
  play: (e: CombatEvent, pace: number) => { impact: number; total: number } | null;
  /** Throw a d20 that lands beside a square showing `natural`. Returns when it settles, in ms. */
  throwDie: (natural: number, beside: Square, pace: number) => number;
  /** Whether turns and falls take a moment. Turning it off also drops whatever is mid-movement. */
  setLively: (on: boolean) => void;
  zoom: (factor: number, clientX?: number, clientY?: number) => void;
  turn: (quarters: number) => void;
  /** Slide the table so the ground under the first point ends up under the second. */
  pan: (fromX: number, fromY: number, toX: number, toY: number) => void;
  reset: () => void;
  zoomed: () => boolean;
  resize: () => void;
  dispose: () => void;
}

const PX = 64; // texture pixels per square
const TILT = 0.92; // radians above the table: steep enough to read squares, low enough for figures
const WALL = 0.85;
const MAX_ZOOM = 3.5;
/** Bigger creatures fill their squares but do not grow quite as fast upward. */
const scaleOf = (p: Piece) => {
  if (p.size > 1) return p.size * (p.size > 2 ? 0.7 : 0.9);
  const size = 'creature' in p.model ? p.model.creature.size : '';
  return /tiny/i.test(size) ? 0.6 : /small/i.test(size) ? 0.8 : 0.94;
};

/** The parts of a pose that a movement sets and hands back when it is done. */
const REST = { push: 0, side: 0, hop: 0, pitch: 0, sway: 0, gait: 0, armR: 0, armL: 0, flap: 0 };
type Figure = typeof REST & {
  key: string;
  root: Group;
  /** Hinges by name; a swarm has several of each. */
  joints: Map<string, Object3D[]>;
  stride: number;
  box: Box3;
  /** Height when standing, for the label. */
  tall: number;
  /** Heading now, and the heading it is turning to. */
  face: number;
  facing: number;
  down: boolean;
  /** 0 standing, 1 flat on its back. */
  tip: number;
};
interface Track {
  from: number;
  ms: number;
  run: (t: number) => void;
  end?: () => void;
}

/** A CSS colour token as something both a 2D canvas and three.js accept. */
function swatches(el: HTMLElement) {
  const css = getComputedStyle(el);
  const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  const seen = new Map<string, string>();
  return (name: string) => {
    let hex = seen.get(name);
    if (!hex) {
      c.fillStyle = css.getPropertyValue(`--${name}`).trim();
      c.fillRect(0, 0, 1, 1);
      const [r, g, b] = c.getImageData(0, 0, 1, 1).data;
      seen.set(name, (hex = `#${new Color(r / 255, g / 255, b / 255).getHexString('')}`));
    }
    return hex;
  };
}

/** A steady pseudo-random number per square, so the stones do not reshuffle on every repaint. */
const grain = (i: number, k = 0) => {
  const s = Math.sin(i * 127.1 + k * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

export function mountBoard(
  canvas: HTMLCanvasElement,
  field: Field,
  onDraw: () => void,
  onLost: () => void,
): BoardHandle {
  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true });
  canvas.addEventListener('webglcontextlost', onLost);
  const color = swatches(canvas);
  const { width: W, height: H } = field;
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const scene = new Scene();
  const camera = new PerspectiveCamera(26, 1, 1, 200);
  const sun = new DirectionalLight('#fff0d2', 2.4);
  scene.add(sun, sun.target, new HemisphereLight('#e4ecff', '#5a4a3a', 1.6));

  /* -- the slab and its painted top -- */
  const sheet = document.createElement('canvas');
  sheet.width = W * PX;
  sheet.height = H * PX;
  const g = sheet.getContext('2d')!;
  const texture = new CanvasTexture(sheet);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  const heights = field.elevation ?? [];
  const steps = (i: number) => heights[i] ?? 0;
  const { geometry, owner } = buildGround(W, H, heights);
  const cliff = paint(color('line-lit'));
  const land = new Mesh(geometry, [new MeshBasicMaterial({ map: texture }), cliff]);
  scene.add(land);
  const lowest = Math.min(0, ...heights) * LIFT;
  const highest = Math.max(0, ...heights) * LIFT;
  if (lowest === 0)
    put(
      scene,
      piece(new BoxGeometry(W + 0.5, 0.7, H + 0.5), color('line')),
      at(W / 2, -0.36, H / 2),
    );
  else {
    // A pit goes through the slab, so only its rim is left.
    const deep = 0.7 - lowest;
    for (const x of [-0.125, W + 0.125])
      put(
        scene,
        piece(new BoxGeometry(0.25, deep, H + 0.5), color('line')),
        at(x, -deep / 2 - 0.01, H / 2),
      );
    for (const z of [-0.125, H + 0.125])
      put(
        scene,
        piece(new BoxGeometry(W, deep, 0.25), color('line')),
        at(W / 2, -deep / 2 - 0.01, z),
      );
  }
  /** How high the ground is under a body `size` squares wide: it stands on the highest of them. */
  const groundY = (x: number, y: number, size = 1) => {
    let top = -Infinity;
    for (let dy = 0; dy < size; dy++)
      for (let dx = 0; dx < size; dx++) top = Math.max(top, steps((y + dy) * W + x + dx));
    return top * LIFT + (field.plated ? TREAD : 0);
  };
  const over = (v: Vector3, by: number) => v.clone().setY(v.y + by);

  /* -- standing things -- */
  const wallSet = new Set(field.walls);
  const hazard = new Map(field.hazards.map((h) => [h.index, h.kind]));
  const difficult = new Set(field.difficult);
  const cover = new Set(field.halfCover);
  const walls = new Map<number, Mesh>();
  const props = new Map<number, Group>();
  for (let i = 0; i < W * H; i++) {
    const cx = (i % W) + 0.5;
    const cz = Math.floor(i / W) + 0.5;
    if (wallSet.has(i)) {
      const h = WALL + grain(i) * 0.12;
      const wall = piece(new BoxGeometry(0.98, h, 0.98), color('line-lit'));
      put(scene, wall, at(cx, steps(i) * LIFT + h / 2, cz));
      walls.set(i, wall);
      continue;
    }
    const kind = hazard.get(i);
    const prop = new Group();
    if (kind === 'spikePit') {
      for (let k = 0; k < 5; k++)
        put(
          prop,
          piece(new ConeGeometry(0.055, 0.34, 5), '#aeb6ad'),
          at((k % 2 ? 0.2 : -0.2) * (k < 4 ? 1 : 0), 0.13, (k < 2 ? -0.2 : 0.2) * (k < 4 ? 1 : 0)),
        );
    } else if (kind === 'emberVent') {
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2 + grain(i, k);
        put(
          prop,
          piece(new IcosahedronGeometry(0.09 + grain(i, k + 9) * 0.05), '#4a3a36'),
          at(Math.cos(a) * 0.31, 0.04, Math.sin(a) * 0.31),
        );
      }
      put(prop, piece(new ConeGeometry(0.1, 0.34, 7), '#ff9a3c'), at(0, 0.15, 0));
      put(prop, piece(new ConeGeometry(0.055, 0.2, 7), '#ffe08a'), at(0.1, 0.1, 0.1));
    } else if (kind === 'noxiousGas') {
      for (let k = 0; k < 4; k++) {
        const puff = new Mesh(
          new SphereGeometry(0.2 + grain(i, k) * 0.12, 12, 10),
          paint('#9fcf6a'),
        );
        (puff.material as MeshToonMaterial).transparent = true;
        (puff.material as MeshToonMaterial).opacity = 0.34;
        (puff.material as MeshToonMaterial).depthWrite = false;
        put(
          prop,
          puff,
          at(grain(i, k + 3) * 0.6 - 0.3, 0.2 + grain(i, k + 5) * 0.3, grain(i, k + 7) * 0.6 - 0.3),
        );
      }
    } else if (kind === 'briar') {
      for (let k = 0; k < 4; k++) {
        const stem = piece(
          new TorusGeometry(0.2 + grain(i, k) * 0.1, 0.026, 5, 12, Math.PI),
          '#56713a',
        );
        put(
          prop,
          stem,
          at(grain(i, k + 2) * 0.36 - 0.18, 0, grain(i, k + 4) * 0.36 - 0.18),
          at(0, grain(i, k + 6) * 3.1, 0),
        );
      }
    } else if (difficult.has(i)) {
      for (let k = 0; k < 4; k++) {
        const r = 0.09 + grain(i, k) * 0.09;
        put(
          prop,
          piece(new IcosahedronGeometry(r), color('ash')),
          at(grain(i, k + 2) * 0.62 - 0.31, r * 0.5, grain(i, k + 4) * 0.62 - 0.31),
          at(grain(i, k + 5) * 3, grain(i, k + 6) * 3, 0),
        );
      }
    } else if (cover.has(i)) {
      put(prop, piece(new BoxGeometry(0.86, 0.36, 0.4), '#9b7a4d'), at(0, 0.18, 0));
      put(
        prop,
        piece(new BoxGeometry(0.5, 0.2, 0.34), '#7f6340'),
        at(0.12, 0.46, 0),
        at(0, 0.14, 0),
      );
    } else continue;
    put(scene, prop, at(cx, steps(i) * LIFT, cz));
    props.set(i, prop);
  }

  /* -- painting the floor -- */
  let pieces: Piece[] = [];
  let marks: Marks | null = null;

  const fill = (i: number, name: string, alpha: number) => {
    g.globalAlpha = alpha;
    g.fillStyle = color(name);
    g.fillRect((i % W) * PX + 2, Math.floor(i / W) * PX + 2, PX - 4, PX - 4);
    g.globalAlpha = 1;
  };
  const edge = (i: number, name: string, width: number) => {
    g.strokeStyle = color(name);
    g.lineWidth = width;
    const o = 2 + width / 2;
    g.strokeRect((i % W) * PX + o, Math.floor(i / W) * PX + o, PX - 2 * o, PX - 2 * o);
  };
  const stripes = (i: number, name: string, gap: number, width: number, lean: 1 | -1) => {
    const x = (i % W) * PX;
    const y = Math.floor(i / W) * PX;
    g.save();
    g.beginPath();
    g.rect(x + 2, y + 2, PX - 4, PX - 4);
    g.clip();
    g.strokeStyle = color(name);
    g.lineWidth = width;
    g.beginPath();
    for (let d = -PX; d < PX * 2; d += gap) {
      g.moveTo(x + d, lean > 0 ? y + PX : y);
      g.lineTo(x + d + PX, lean > 0 ? y : y + PX);
    }
    g.stroke();
    g.restore();
  };

  /** Higher squares catch more light; every drop gets a bright lip above and a shadow below. */
  const relief = () => {
    for (let i = 0; i < W * H; i++) {
      const up = steps(i);
      if (up) fill(i, up > 0 ? 'bone' : 'edge', up > 0 ? 0.07 * up : -0.2 * up);
      const [x, y] = [i % W, Math.floor(i / W)];
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const [nx, ny] = [x + dx, y + dy];
        const drop = nx < 0 || ny < 0 || nx >= W || ny >= H ? up : up - steps(ny * W + nx);
        if (!drop) continue;
        const wide = drop > 0 ? 5 : 12;
        g.fillStyle = color(drop > 0 ? 'bone-dim' : 'edge');
        g.globalAlpha = drop > 0 ? 0.85 : 0.55;
        g.fillRect(
          x * PX + (dx > 0 ? PX - wide : 0),
          y * PX + (dy > 0 ? PX - wide : 0),
          dx ? wide : PX,
          dy ? wide : PX,
        );
      }
    }
    g.globalAlpha = 1;
  };

  const font = getComputedStyle(canvas).fontFamily;
  /** A sign on square `i`, upright for whoever is looking. */
  const sign = (i: number, text: string, name: string) => {
    g.save();
    g.translate(((i % W) + 0.5) * PX, (Math.floor(i / W) + 0.5) * PX);
    g.rotate((-quarters * Math.PI) / 2);
    g.font = `700 40px ${font}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = color(name);
    g.fillText(text, 0, 2);
    g.restore();
  };
  const paintPlates = (plates: FloorView['plates']) => {
    plates.forEach(({ state, traps }, i) => {
      if (state === 'broken') return fill(i, 'edge', 1);
      if (state === 'hidden') return fill(i, 'bone', 0.14);
      if (state === 'held') fill(i, 'brass', 0.5);
      if (state === 'safe') fill(i, 'verd', 0.55);
      if (state === 'trap' || state === 'sprung') fill(i, 'oxblood', 0.7);
      if (state === 'safe') sign(i, '✓', 'bone');
      if (state === 'trap') sign(i, '✕', 'bone');
      if (traps != null)
        sign(i, String(traps), ['ash', 'bone', 'brass-lit'][traps] ?? 'oxblood-lit');
    });
  };

  const paintFloor = () => {
    g.fillStyle = color('edge');
    g.fillRect(0, 0, sheet.width, sheet.height);
    for (let i = 0; i < W * H; i++) {
      fill(i, 'slab-2', 1);
      fill(i, 'edge', grain(i) * 0.22);
      const kind = hazard.get(i);
      if (wallSet.has(i)) continue;
      if (kind === 'emberVent') fill(i, 'brass', 0.45);
      else if (kind === 'noxiousGas') fill(i, 'verd', 0.5);
      else if (kind === 'spikePit') fill(i, 'edge', 0.8);
      else if (difficult.has(i)) fill(i, 'verd', 0.28);
      else if (cover.has(i)) fill(i, 'brass', 0.16);
    }
    if (marks?.plates) paintPlates(marks.plates);
    if (marks) {
      const m = marks;
      const each = (s: ReadonlySet<number>, f: (i: number) => void) =>
        s.forEach((i) => !wallSet.has(i) && f(i));
      each(m.zone, (i) => {
        fill(i, 'violet', 0.6);
        edge(i, 'violet-lit', 3);
      });
      each(m.danger, (i) => stripes(i, 'oxblood', 20, 8, -1));
      each(m.threat, (i) => fill(i, 'oxblood', 0.42));
      each(m.reach, (i) => {
        if (m.provoke.has(i)) {
          stripes(i, 'brass', 14, 4, 1);
          edge(i, 'brass', 4);
        } else {
          fill(i, 'verd', 0.4);
          edge(i, 'verd-lit', 4);
        }
      });
      for (const s of m.aim?.squares ?? []) {
        const i = s.y * W + s.x;
        fill(i, m.aim!.legal ? 'violet' : 'oxblood', 0.62);
        edge(i, m.aim!.legal ? 'violet-lit' : 'oxblood-lit', 4);
      }
    }
    // Over the washes, so a cliff still shows through a lit-up square.
    if (field.elevation) relief();
    if (marks) {
      const m = marks;
      if (m.route.length > 1) {
        g.lineJoin = g.lineCap = 'round';
        const mid = (s: Square) => [(s.x + 0.5) * PX, (s.y + 0.5) * PX] as const;
        for (const [name, w] of [
          ['edge', 18],
          ['bone', 10],
        ] as const) {
          g.strokeStyle = color(name);
          g.lineWidth = w;
          g.beginPath();
          m.route.forEach((s) => g.lineTo(...mid(s)));
          g.stroke();
        }
        for (const s of m.route.slice(1)) {
          if (!m.provoke.has(s.y * W + s.x)) continue;
          g.fillStyle = color('brass-lit');
          g.beginPath();
          g.arc(...mid(s), 13, 0, 7);
          g.fill();
        }
        const end = m.route[m.route.length - 1];
        edge(end.y * W + end.x, 'bone', 7);
      }
      if (m.cursor) {
        g.setLineDash([10, 8]);
        edge(m.cursor.y * W + m.cursor.x, 'bone', 4);
        g.setLineDash([]);
      }
      for (const p of pieces) {
        const target = m.targets.has(p.id);
        if (p.id !== m.active && !target) continue;
        const r = (p.size / 2 - 0.05) * PX;
        const [cx, cy] = [(p.x + p.size / 2) * PX, (p.y + p.size / 2) * PX];
        g.fillStyle = color(target ? 'oxblood' : 'brass');
        g.globalAlpha = 0.55;
        g.beginPath();
        g.arc(cx, cy, r + 3, 0, 7);
        g.fill();
        g.globalAlpha = 1;
        g.strokeStyle = color(target ? 'oxblood-lit' : 'brass-lit');
        g.lineWidth = m.locked === p.id ? 11 : 6;
        if (target && m.locked !== p.id) g.setLineDash([14, 9]);
        g.beginPath();
        g.arc(cx, cy, r, 0, 7);
        g.stroke();
        g.setLineDash([]);
      }
    }
    texture.needsUpdate = true;
  };

  /* -- the pieces -- */
  const figures = new Map<string, Figure>();
  let jolt = 0;

  const mid = (q: Piece) => at(q.x + q.size / 2, groundY(q.x, q.y, q.size), q.y + q.size / 2);
  const bearing = (from: Vector3, to: Vector3) => Math.atan2(to.x - from.x, to.z - from.z);

  /** Put a figure in the pose its fields describe. Everything that moves one goes through here. */
  const pose = (f: Figure) => {
    const body = f.root.children[0];
    const fall = f.tip * f.tip; // gathers speed on the way down
    f.root.rotation.y = f.face;
    body.rotation.set(-fall * (Math.PI / 2) + f.pitch, 0, f.sway);
    body.position.set(f.side, fall * 0.3 + f.hop, fall * 0.7 + f.push);
    for (const [name, sign] of [
      ['legA', 1],
      ['legB', -1],
    ] as const)
      for (const o of f.joints.get(name) ?? []) o.rotation.x = sign * f.stride * f.gait;
    for (const o of f.joints.get('armR') ?? []) o.rotation.x = f.armR - f.stride * f.gait * 0.5;
    for (const o of f.joints.get('armL') ?? []) o.rotation.x = f.armL + f.stride * f.gait * 0.5;
    for (const o of f.joints.get('wingL') ?? []) o.rotation.z = 0.4 + f.flap;
    for (const o of f.joints.get('wingR') ?? []) o.rotation.z = -0.4 - f.flap;
  };

  /** Bring every figure to where `pieces` says it is. While `lively`, turns and falls take a moment. */
  const placePieces = () => {
    const live = new Set(pieces.map((p) => p.id));
    for (const [id, f] of figures)
      if (!live.has(id)) {
        scene.remove(f.root);
        discard(f.root);
        figures.delete(id);
      }
    const taken = new Set<number>();
    for (const p of pieces) {
      const key = JSON.stringify(p.model) + p.side;
      let f = figures.get(p.id);
      const fresh = f?.key !== key;
      if (!f || fresh) {
        if (f) {
          scene.remove(f.root);
          discard(f.root);
        }
        const body =
          'hero' in p.model
            ? buildFigure(p.model.hero).root
            : buildMonster(p.model.creature, p.side === 'monsters');
        bake(body);
        const joints = new Map<string, Object3D[]>();
        body.traverse((o) => {
          if (o.name) joints.set(o.name, [...(joints.get(o.name) ?? []), o]);
        });
        const root = new Group();
        root.add(body);
        scene.add(root);
        // Smaller on plates, so the numbers behind can still be read.
        root.scale.setScalar(scaleOf(p) * (field.plated ? 0.72 : 1));
        f = {
          ...REST,
          key,
          root,
          joints,
          stride: (body.userData.stride as number | undefined) ?? 0.6,
          box: new Box3(),
          tall: 0,
          face: 0,
          facing: 0,
          tip: 0,
          down: p.down,
        };
        pose(f);
        root.updateMatrixWorld(true);
        f.tall = f.box.setFromObject(root).max.y;
        figures.set(p.id, f);
      }
      const here = mid(p);
      f.root.position.copy(here);
      // Face the nearest enemy still standing; the fallen are tipped over where they stood.
      const foe = pieces
        .filter((q) => q.side !== p.side && !q.down)
        .sort((a, b) => mid(a).distanceTo(here) - mid(b).distanceTo(here))[0];
      if (foe && !p.down) f.facing = bearing(here, mid(foe));
      f.down = p.down;
      if (fresh || !lively) {
        f.face = f.facing;
        f.tip = p.down ? 1 : 0;
      }
      pose(f);
      f.root.updateMatrixWorld(true);
      f.box.setFromObject(f.root);
      if (!p.down)
        for (let dx = 0; dx < p.size; dx++)
          for (let dy = 0; dy < p.size; dy++) taken.add((p.y + dy) * W + p.x + dx);
    }
    // A figure and a crate cannot share a square; gas drifts round whoever is in it.
    for (const [i, prop] of props) prop.visible = hazard.get(i) === 'noxiousGas' || !taken.has(i);
  };

  /* -- movement -- */
  let lively = false;
  let lastFrame = 0;
  let tracks: Track[] = [];
  const track = (wait: number, ms: number, run: (t: number) => void, end?: () => void) =>
    tracks.push({ from: performance.now() + wait, ms, run, end });

  const effects = makeEffects(scene, track);
  const setPlates = field.plated && makePlates(scene, texture, W, H, color('line-lit'), track);
  let die: ReturnType<typeof buildDie> | null = null;

  /** Advance every track, and ease each figure's turn and fall. True while anything still moves. */
  const animate = (): boolean => {
    const now = performance.now();
    const dt = Math.min(50, now - lastFrame);
    lastFrame = now;
    const running = tracks;
    tracks = [];
    for (const t of running) {
      const k = (now - t.from) / t.ms;
      if (k >= 0) t.run(Math.min(1, k));
      if (k < 1) tracks.push(t);
      else t.end?.();
    }
    let busy = tracks.length > 0;
    for (const f of figures.values()) {
      const turn = Math.atan2(Math.sin(f.facing - f.face), Math.cos(f.facing - f.face));
      const tip = f.down ? 1 : 0;
      if (Math.abs(turn) < 0.02) f.face = f.facing;
      else f.face += turn * Math.min(1, dt / 70);
      if (f.tip !== tip)
        f.tip = Math.max(0, Math.min(1, f.tip + Math.sign(tip - f.tip) * (dt / 340)));
      busy ||= f.face !== f.facing || f.tip !== tip;
      pose(f);
    }
    return busy;
  };

  /** Up to 1 and back to 0. */
  const bump = (t: number) => Math.sin(Math.PI * t);

  const walk = (p: Piece, path: Square[], pace: number) => {
    const f = figures.get(p.id)!;
    const stops = path.map((s) => mid({ ...p, ...s }));
    const legs = stops.length - 1;
    const ms = Math.min(1000, 135 * legs) * pace;
    track(
      0,
      ms,
      (t) => {
        const along = t * legs;
        const i = Math.min(legs - 1, Math.floor(along));
        const [a, b, k] = [stops[i], stops[i + 1], along - i];
        f.root.position.lerpVectors(a, b, k);
        // Up before across, across before down, so nobody walks through a cliff.
        const rise = b.y > a.y ? Math.min(1, k * 2) : Math.max(0, k * 2 - 1) ** 2;
        f.root.position.y = a.y + (b.y - a.y) * rise;
        f.facing = bearing(stops[i], stops[i + 1]);
        f.gait = t < 1 ? Math.sin(along * Math.PI) : 0;
        f.hop = Math.abs(Math.sin(along * Math.PI)) * 0.05;
        f.sway = t < 1 ? Math.sin(along * Math.PI) * 0.05 : 0;
        f.flap = t < 1 ? Math.sin(along * Math.PI * 2) * 0.5 : 0;
      },
      () => Object.assign(f, REST),
    );
    return { impact: ms, total: ms + 60 * pace };
  };

  const recoil = (f: Figure, wait: number, hard: boolean) =>
    track(wait, hard ? 300 : 220, (t) => {
      f.push = -bump(t) * (hard ? 0.34 : 0.2);
      f.pitch = -bump(t) * (hard ? 0.4 : 0.24);
      f.armL = f.armR = -bump(t) * 0.5;
    });

  const strike = (e: Extract<CombatEvent, { kind: 'attack' }>, pace: number) => {
    const a = pieces.find((p) => p.id === e.attacker);
    const b = pieces.find((p) => p.id === e.target);
    const from = figures.get(e.attacker);
    const to = figures.get(e.target);
    if (!a || !b || !from || !to || a === b) return null;
    const [p, q] = [mid(a), mid(b)];
    from.facing = bearing(p, q);
    // Edge to edge: anything past a long reach was shot, thrown or cast.
    const gap = Math.max(Math.abs(p.x - q.x), Math.abs(p.z - q.z)) - (a.size + b.size) / 2;
    const far = gap > 2;
    const armed = from.joints.has('armR');
    const wind = (far ? 190 : 170) * pace;
    const fly = far ? Math.min(260, 60 + gap * 18) * pace : 90 * pace;
    const impact = wind + fly;
    const reach = far ? 0 : Math.min(1.4, 0.3 + gap * 0.5) / from.root.scale.x;
    track(0, wind, (t) => {
      from.push = -0.1 * t;
      if (far) from.armL = from.armR = -1.35 * t;
      else if (armed) from.armR = -2.1 * t;
      else from.pitch = -0.28 * t;
      from.flap = t * 0.5;
    });
    if (far) {
      const start = over(p, from.tall * 0.62);
      const end = over(q, to.tall * 0.5);
      if (e.damageType === 'lightning') effects.zap(start, end, impact - 40 * pace);
      else {
        // Magic Missile logs its darts in the name; they fan out and come together.
        const darts = Number(/\((\d+) darts\)/.exec(e.weapon)?.[1] ?? 1);
        for (let i = 0; i < darts; i++) {
          const arc = darts > 1 ? (i - (darts - 1) / 2) * 0.7 : 0;
          effects.missile(start, end, e.damageType, wind, fly, arc);
        }
      }
    } else
      track(wind, fly, (t) => {
        const k = t * t;
        from.push = -0.1 + (reach + 0.1) * k;
        if (armed) from.armR = -2.1 + 3.1 * k;
        else from.pitch = -0.28 + 0.62 * k;
        from.flap = 0.5 - k;
      });
    const held = {
      push: far ? -0.1 : reach,
      armR: far ? -1.35 : armed ? 1 : 0,
      armL: far ? -1.35 : 0,
      pitch: far || armed ? 0 : 0.34,
    };
    track(
      impact,
      200 * pace,
      (t) => {
        const k = 1 - t;
        from.push = held.push * k;
        from.armR = held.armR * k;
        from.armL = held.armL * k;
        from.pitch = held.pitch * k;
        from.flap = -0.5 * k * (far ? 0 : 1);
      },
      () => Object.assign(from, REST),
    );
    if (e.outcome === 'hit' || e.outcome === 'crit') {
      recoil(to, impact, e.outcome === 'crit');
      const chest = over(q, to.tall * 0.5);
      effects.hit(
        chest,
        e.damageType,
        impact,
        (e.outcome === 'crit' ? 1.5 : 1) * Math.sqrt(b.size),
      );
    } else if (!to.down)
      track(impact - 70 * pace, 260, (t) => {
        to.side = bump(t) * 0.24;
        to.sway = -bump(t) * 0.2;
      });
    if (e.outcome === 'crit')
      track(impact, 200, (t) => {
        jolt = t < 1 ? Math.sin(t * 40) * 0.09 * (1 - t) : 0;
      });
    return { impact, total: impact + 230 * pace };
  };

  /** Caught by the spell now going off: their results land together, and its effect covers them. */
  let caught = new Set<string>();

  const conjure = (e: Extract<CombatEvent, { kind: 'cast' }>, pace: number) => {
    const from = figures.get(e.caster);
    const by = pieces.find((p) => p.id === e.caster);
    if (!from || !by) return null;
    caught = new Set(e.targets);
    const p = mid(by);
    const type = e.helpful ? 'heal' : e.damageType;
    const wind = 230 * pace;
    const squares = (e.area?.squares ?? []).filter((s) => !wallSet.has(s.y * W + s.x));
    const spot = (s: Square) => at(s.x + 0.5, groundY(s.x, s.y) + 0.12, s.y + 0.5);
    const victims = e.targets.flatMap((id) => {
      const q = pieces.find((x) => x.id === id);
      return q ? [{ q, f: figures.get(id)! }] : [];
    });
    const centre = e.area && spot(e.area.origin);
    // A blast thrown somewhere else flies there first; everything else starts at the caster.
    const thrown = e.form === 'burst' && !!centre && centre.distanceTo(p) > by.size;
    const fly = thrown ? Math.min(300, 80 + centre.distanceTo(p) * 18) * pace : 0;
    const heading =
      e.form === 'burst' ? thrown && centre : (squares[squares.length - 1] ?? victims[0]?.q);
    if (heading) {
      const to = heading instanceof Vector3 ? heading : spot(heading);
      if (to.distanceTo(p) > 0.6) from.facing = bearing(p, to);
    }
    const arms = from.joints.has('armR');
    track(
      0,
      wind + fly + 260 * pace,
      (t) => {
        const up = Math.min(1, t * 3) * Math.min(1, (1 - t) * 3);
        from.armL = from.armR = -2.3 * up;
        from.pitch = (arms ? -0.08 : t < 0.35 ? -0.3 : 0.24) * up;
        from.flap = 0.6 * up;
      },
      () => Object.assign(from, REST),
    );
    if (!squares.length) {
      for (const { q, f } of victims) effects.hit(over(mid(q), f.tall * 0.3), type, wind, 1.15);
      return { impact: wind, total: wind + 200 * pace };
    }
    if (thrown)
      effects.missile(over(p, from.tall * 0.7), over(centre, 0.28), type ?? 'arcane', wind, fly);
    const start = wind + fly;
    const heart = thrown ? centre : p;
    const reach = Math.max(1, ...squares.map((s) => spot(s).distanceTo(heart)));
    const sweep = Math.min(420, reach * 55) * pace;
    // A wave is one thing passing over every square; anything else breaks out on each of them.
    if (styleOf(type).motion === 'ring')
      effects.scatter([{ at: over(heart, 0.12), delay: 0 }], type, start, reach * 1.3);
    else
      effects.scatter(
        squares.map((s) => ({ at: spot(s), delay: (spot(s).distanceTo(heart) / reach) * sweep })),
        type,
        start,
        1.1,
      );
    if (type === 'lightning') {
      const far = squares.reduce((a, b) => (spot(b).distanceTo(p) > spot(a).distanceTo(p) ? b : a));
      if (e.form === 'line') effects.zap(over(p, from.tall * 0.6), over(spot(far), 0.38), start);
      else
        for (const { q, f } of victims)
          effects.zap(over(heart, 2.3), over(mid(q), f.tall / 2), start);
    }
    const mean = squares
      .reduce<Vector3>((sum, s) => sum.add(spot(s)), new Vector3())
      .divideScalar(squares.length);
    effects.flash(mean, type, start, 26);
    if (squares.length > 12 && !e.helpful)
      track(start, 260, (t) => {
        jolt = t < 1 ? Math.sin(t * 44) * 0.06 * (1 - t) : 0;
      });
    return { impact: start + sweep * 0.7, total: start + sweep };
  };

  /** Zoomed in, the action can be off the edge: slide over to whoever is acting. */
  const follow = (id: string) => {
    const f = figures.get(id);
    if (!f || zoom === 1) return;
    const seen = f.root.position.clone().project(camera);
    if (Math.abs(seen.x) < 0.75 && Math.abs(seen.y) < 0.75) return;
    const from = target.clone();
    const to = f.root.position.clone();
    track(0, 240, (t) => target.lerpVectors(from, to, t * (2 - t)));
  };

  /* -- the camera -- */
  const home = at(W / 2, 0, H / 2);
  const target = home.clone();
  let zoom = 1;
  let quarters = 0;
  let angle = 0;
  let frame = 0;
  let dirtyFloor = true;
  let dirtyWalls = true;

  const aim = (distance: number, focus: Vector3) => {
    const flat = Math.cos(TILT) * distance;
    camera.position.set(
      focus.x + Math.sin(angle) * flat,
      Math.sin(TILT) * distance,
      focus.z + Math.cos(angle) * flat,
    );
    camera.lookAt(focus);
    camera.updateMatrixWorld();
  };
  /** The nearest distance at which the whole board, figures included, is in view. */
  const fit = () => {
    let near = 4;
    let far = 160;
    for (let k = 0; k < 14; k++) {
      const d = (near + far) / 2;
      aim(d, home);
      const inside = [0, W].every((x) =>
        [0, H].every((z) =>
          [lowest - 0.7, highest + 1.2].every((y) => {
            const p = at(x, y, z).project(camera);
            return Math.abs(p.x) < 0.985 && Math.abs(p.y) < 0.985;
          }),
        ),
      );
      if (inside) far = d;
      else near = d;
    }
    return far;
  };
  let whole = 40;

  /** Walls between the camera and somebody (or somewhere they could step) turn to glass. */
  const seeThrough = () => {
    const q = ((quarters % 4) + 4) % 4;
    const [bx, by] = [
      [0, -1],
      [-1, 0],
      [0, 1],
      [1, 0],
    ][q]; // one square further from the camera
    const wanted = new Set<number>(marks?.reach);
    for (const p of pieces)
      for (let dx = 0; dx < p.size; dx++)
        for (let dy = 0; dy < p.size; dy++) wanted.add((p.y + dy) * W + p.x + dx);
    for (const [i, wall] of walls) {
      const x = (i % W) + bx;
      const y = Math.floor(i / W) + by;
      const hides = x >= 0 && y >= 0 && x < W && y < H && wanted.has(y * W + x);
      const m = wall.material as MeshToonMaterial;
      if (m.transparent === hides) continue;
      m.transparent = hides;
      m.opacity = hides ? 0.32 : 1;
      m.depthWrite = !hides;
      m.needsUpdate = true;
      wall.children[0].visible = !hides;
    }
  };

  const step = () => {
    frame = 0;
    const want = (quarters * Math.PI) / 2;
    const left = want - angle;
    angle = still || Math.abs(left) < 0.004 ? want : angle + left * 0.18;
    const moving = animate();
    if (moving || angle !== want) frame = requestAnimationFrame(step);
    if (dirtyFloor) paintFloor();
    if (dirtyWalls) seeThrough();
    dirtyFloor = dirtyWalls = false;
    whole = fit();
    aim(whole / zoom, target);
    camera.position.x += jolt;
    // The light stays over the viewer's left shoulder, so figures read the same from every side.
    sun.position.copy(target).add(at(Math.sin(angle - 0.6) * 8, 11, Math.cos(angle - 0.6) * 8));
    sun.target.position.copy(target);
    INK.uniforms.width.value = 0.02;
    renderer.render(scene, camera);
    onDraw();
  };
  const redraw = () => {
    if (!frame) lastFrame = performance.now();
    if (!frame) frame = requestAnimationFrame(step);
  };

  const ray = new Raycaster();
  const ground = new Plane(at(0, 1, 0), 0);
  const point = (clientX: number, clientY: number) => {
    const r = canvas.getBoundingClientRect();
    ray.setFromCamera(
      new Vector2(((clientX - r.left) / r.width) * 2 - 1, 1 - ((clientY - r.top) / r.height) * 2),
      camera,
    );
  };
  const cast = (clientX: number, clientY: number) => {
    point(clientX, clientY);
    return ray.ray.intersectPlane(ground, new Vector3());
  };
  const toScreen = (v: Vector3) => {
    const p = v.project(camera);
    return { x: ((p.x + 1) / 2) * canvas.clientWidth, y: ((1 - p.y) / 2) * canvas.clientHeight };
  };
  const keepOnTable = () => {
    if (zoom === 1) target.copy(home);
    target.set(Math.max(0, Math.min(W, target.x)), 0, Math.max(0, Math.min(H, target.z)));
  };

  const handle: BoardHandle = {
    setPieces(next) {
      pieces = next;
      placePieces();
      dirtyFloor = dirtyWalls = true;
      redraw();
    },
    setMarks(next) {
      marks = next;
      if (setPlates && next.plates)
        setPlates(
          next.plates.map((p) => p.state),
          lively,
        );
      dirtyFloor = dirtyWalls = true;
      redraw();
    },
    pick(clientX, clientY, only) {
      point(clientX, clientY);
      const face = ray.intersectObject(land, false)[0]?.faceIndex;
      const i = face == null ? null : owner[face >> 1];
      let id: string | null = null;
      let best = Infinity;
      for (const [key, f] of figures) {
        if (only && !only.has(key)) continue;
        const hit = ray.ray.intersectBox(f.box, new Vector3());
        const d = hit ? hit.distanceTo(ray.ray.origin) : Infinity;
        if (d < best) [best, id] = [d, key];
      }
      return { square: i == null ? null : { x: i % W, y: Math.floor(i / W) }, id };
    },
    project(x, y, height) {
      return toScreen(at(x, groundY(Math.floor(x), Math.floor(y)) + height, y));
    },
    overhead(id) {
      const f = figures.get(id);
      if (!f) return { x: 0, y: 0 };
      return toScreen(over(f.root.position, f.tall + (0.5 - f.tall) * f.tip + 0.08));
    },
    play(e, pace) {
      let timing: { impact: number; total: number } | null = null;
      if (e.kind === 'turn' || e.kind === 'move' || e.kind === 'attack') caught.clear();
      if (e.kind === 'move') {
        const p = pieces.find((q) => q.id === e.actor);
        // The plan may have been cut short, so walk only as far as it got.
        const plan = e.path ?? [e.from, e.to];
        const last = plan.findIndex((s) => s.x === e.to.x && s.y === e.to.y);
        const path = last > 0 ? plan.slice(0, last + 1) : [e.from, e.to];
        if (path[0].x !== e.from.x || path[0].y !== e.from.y) path.unshift(e.from);
        const still = e.from.x === e.to.x && e.from.y === e.to.y;
        if (p && !still) {
          follow(e.actor);
          timing = walk(p, path, pace);
        }
      } else if (e.kind === 'attack') {
        follow(e.attacker);
        timing = strike(e, pace);
      } else if (e.kind === 'cast') {
        follow(e.caster);
        timing = conjure(e, pace);
      } else if (e.kind === 'save') {
        const f = figures.get(e.who);
        const loss = hpLoss(e);
        const inBlast = caught.has(e.who);
        if (f && loss) {
          const chest = over(f.root.position, f.tall * 0.4);
          if (loss.by > 0) recoil(f, 0, false);
          if (!inBlast) effects.hit(chest, loss.by > 0 ? loss.type : 'heal', 0);
          // The whole blast hits at once; a lone save gets its own moment.
          timing = { impact: 0, total: (inBlast ? 45 : 240) * pace };
        }
      } else if (e.kind === 'condition') {
        const f = figures.get(e.who);
        if (f && e.applied && !caught.has(e.who)) {
          effects.hit(over(f.root.position, 0.15), undefined, 0);
          timing = { impact: 0, total: 200 * pace };
        }
      } else if (e.kind === 'downed' || e.kind === 'defeated') {
        timing = { impact: 0, total: Math.max(345, 380 * pace) };
      }
      if (timing) redraw();
      return timing;
    },
    throwDie(natural, beside, pace) {
      const d = (die ??= buildDie(color('bone'), color('edge'), font));
      // On the viewer's side of the square, so the figure on it stays in view.
      const spot = at(beside.x + 0.5, 0.62, beside.y + 0.5);
      spot.x = Math.max(0.5, Math.min(W - 0.5, spot.x + Math.sin(angle) * 1.05));
      spot.z = Math.max(0.5, Math.min(H - 0.5, spot.z + Math.cos(angle) * 1.05));
      const settle = 950 * pace;
      const move = d.throwTo(natural, spot, camera);
      d.root.scale.setScalar(1);
      scene.add(d.root);
      track(0, settle, move);
      if (natural === 20 || natural === 1)
        effects.flash(spot, natural === 20 ? 'heal' : 'necrotic', settle, 18);
      track(
        settle + 900 * pace,
        180,
        (t) => d.root.scale.setScalar(Math.max(0.01, 1 - t)),
        () => scene.remove(d.root),
      );
      redraw();
      return settle;
    },
    setLively(on) {
      lively = on;
      if (on) return;
      for (const t of tracks) {
        t.run(1);
        t.end?.();
      }
      tracks = [];
      jolt = 0;
      effects.dark();
      for (const f of figures.values()) Object.assign(f, REST);
      placePieces();
      redraw();
    },
    zoom(factor, clientX, clientY) {
      const before = clientX != null && clientY != null ? cast(clientX, clientY) : null;
      zoom = Math.max(1, Math.min(MAX_ZOOM, zoom * factor));
      if (before) {
        aim(whole / zoom, target);
        const after = cast(clientX!, clientY!);
        if (after) target.add(before).sub(after);
      }
      keepOnTable();
      redraw();
    },
    turn(n) {
      quarters += n;
      dirtyWalls = dirtyFloor = true;
      redraw();
    },
    pan(fromX, fromY, toX, toY) {
      const a = cast(fromX, fromY);
      const b = cast(toX, toY);
      if (!a || !b) return;
      target.add(a).sub(b);
      keepOnTable();
      redraw();
    },
    reset() {
      zoom = 1;
      quarters = canvas.clientWidth < canvas.clientHeight ? -1 : 0; // upright: party at the near end
      dirtyWalls = dirtyFloor = true;
      keepOnTable();
      redraw();
    },
    zoomed: () => zoom > 1,
    resize() {
      const { clientWidth: w, clientHeight: h } = canvas;
      if (!w || !h) return;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      redraw();
    },
    dispose() {
      cancelAnimationFrame(frame);
      canvas.removeEventListener('webglcontextlost', onLost);
      if (die) {
        scene.add(die.root);
        die.dispose();
      }
      discard(scene);
      texture.dispose();
      renderer.dispose();
    },
  };
  handle.resize();
  handle.reset();
  angle = (quarters * Math.PI) / 2; // open already facing the right way
  return handle;
}
