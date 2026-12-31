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
  Group,
  IcosahedronGeometry,
  Light,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Plane,
  PointLight,
  Raycaster,
  RepeatWrapping,
  Scene,
  SphereGeometry,
  SRGBColorSpace,
  TorusGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
  type Texture,
  type Object3D,
} from 'three';
import type { CombatEvent } from '../../game/combat/events';
import type { HazardKind } from '../../game/combat/hazards';
import type { SpanView } from '../../game/rooms/collapsingSpan';
import type { Drag, RingView } from '../../game/rooms/sigilLock';
import type { VaultView } from '../../game/rooms/codeVault';
import type { TomeView } from '../../game/rooms/cursedTome';
import type { FacesView } from '../../game/rooms/stoneFaces';
import type { CampView } from '../../game/rooms/camp';
import type { ForgeBoardView } from '../../game/rooms/forge';
import type { HoardView } from '../../game/rooms/hoard';
import { litBy, type MarketView } from '../../game/rooms/market';
import type { HallView, Point } from '../../game/rooms/mirrorHall';
import type { FloorView } from '../../game/rooms/pressureFloor';
import type { CreatureLook } from '../../game/state/GameStateManager';
import {
  at,
  buildFigure,
  discard,
  lightUp,
  paint,
  piece,
  put,
  type FigureSpec,
} from '../inventory/figure';
import { bake } from './bake';
import { billows, makeEffects, styleOf } from './effects';
import { buildGround, buildRim, LIFT, RIM } from './ground';
import { buildMonster } from './monsters';
import { buildDie } from './die';
import { hpLoss } from './playback';
import { makeFaces } from './faces';
import { makeCamp } from './camp';
import { makeForge } from './forge';
import { makeHoard } from './hoard';
import { makeMarket } from './market';
import { makeMirrors } from './mirrors';
import { mix, paintCourses, paintGround, roughen } from './floor';
import { loadKit, type Kit } from './kit';
import { makePlates, makeRopes, TREAD } from './plates';
import { makeRings } from './rings';
import { DOOR, makeVault } from './vault';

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
  /** What sort of place it is: a crypt's cover is tombs. */
  theme?: 'crypt';
  /** The ground is loose plates: `Marks.plates` says how each one stands. */
  plated?: boolean;
  /** Those plates are a bridge: `Marks.slabs` says what each will bear. */
  span?: boolean;
  /** Rows a lamp shines in at and an eye watches from: `Marks.mirrors` and `light` do the rest. */
  hall?: { lamp: number; eye: number };
  /** How many rings a sigil lock has: `Marks.lock` says how they stand. */
  rings?: number;
  /** The vault door, its dials and its lever: `Marks.vault` says how they stand. */
  vault?: boolean;
  /** Stone faces down the left side: `Marks.faces` says what is known of them. */
  faces?: number;
  /** Loot lying about: `Marks.hoard` says what is left of it. */
  hoard?: boolean;
  /** A fire, and what is done round it: `Marks.camp` says how high it burns. */
  camp?: boolean;
  /** A smithy: `Marks.forge` says what is on the anvil and how hot it is. */
  forge?: boolean;
  /** A goblin market: `Marks.market` says what is left on its stalls. */
  market?: boolean;
  /** Little light to see by. */
  dark?: boolean;
}
export interface Piece {
  id: string;
  side: 'party' | 'monsters';
  x: number;
  y: number;
  size: number;
  down: boolean;
  /** On its back if it walks upright, or else sunk down where it lies. */
  asleep?: boolean;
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
  slabs?: SpanView['slabs'];
  mirrors?: HallView['mirrors'];
  /** The rings, and where a turn would seem to take them. */
  lock?: { rings: RingView[]; ghosts: Drag[] };
  vault?: VaultView;
  light?: { line: Point[]; open: boolean };
  /** Where the light would seem to go. */
  ghost?: Point[];
  /** Words painted on the floor. */
  signs?: Array<{ square: number; text: string; color: string }>;
  /** Longer ones, starting on `square` and running `wide` squares. */
  words?: Array<{ square: number; wide: number; text: string; color: string }>;
  /** A page being read: its blots, and the line through it. */
  ink?: { page: TomeView['page']; strokes: number[][] };
  faces?: FacesView['faces'];
  hoard?: HoardView;
  camp?: CampView;
  forge?: ForgeBoardView;
  market?: MarketView;
}
export interface Pick {
  square: Square | null;
  id: string | null;
}
export interface BoardHandle {
  setPieces: (pieces: Piece[]) => void;
  setMarks: (marks: Marks) => void;
  /** With `only`, creatures not in it are looked straight through. */
  pick: (clientX: number, clientY: number) => Pick;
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

export { loadKit };

const PX = 64; // what the painters below measure a square in
const FINE = 1.5; // texture pixels to each of those
const TILT = 0.92; // radians above the table: steep enough to read squares, low enough for figures
const WALL = 0.85;
/** Scenery by what it means on the board: [model, how wide, how tall], in squares. */
const ROUGH = [
  ['rubble_half', 0.92, 0.26],
  ['rubble_large', 1.02, 0.24],
  ['rubble_half', 0.8, 0.3],
  ['floor_dirt_small_weeds', 0.95, 0.12],
] as const;
const COVER = [
  ['barrel_large', 0.62, 0.62],
  ['box_large', 0.62, 0.56],
  ['barrel_small_stack', 0.86, 0.66],
  ['crates_stacked', 0.84, 0.78],
  ['table_medium_broken', 0.92, 0.42],
  ['keg', 0.66, 0.6],
  ['barrier_half', 0.96, 0.5],
] as const;
const LITTER = [
  ['rubble_half', 0.8, 0.34],
  ['rubble_large', 1.3, 0.3],
  ['rubble_half', 0.55, 0.26],
  ['floor_dirt_small_weeds', 0.8, 0.14],
  ['floor_dirt_small_weeds', 0.7, 0.12],
] as const;
const MAX_ZOOM = 3.5;
/** Bigger creatures fill their squares but do not grow quite as fast upward. */
const scaleOf = (p: Piece) => {
  if (p.size > 1) return p.size * (p.size > 2 ? 0.7 : 0.9);
  const size = 'creature' in p.model ? p.model.creature.size : '';
  return /tiny/i.test(size) ? 0.6 : /small/i.test(size) ? 0.8 : 0.94;
};

/** The parts of a pose that a movement sets and hands back when it is done. */
const REST = {
  push: 0,
  side: 0,
  hop: 0,
  pitch: 0,
  sway: 0,
  gait: 0,
  armR: 0,
  armL: 0,
  flap: 0,
  jaw: 0,
};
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
  asleep: boolean;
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
  kit: Kit,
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
  const light = lightUp(renderer, scene, Math.hypot(W, H) / 2 + 1.5);
  const sun = light.lamp;

  /* -- the slab and its painted top -- */
  const sheet = document.createElement('canvas');
  sheet.width = W * PX * FINE;
  sheet.height = H * PX * FINE;
  const g = sheet.getContext('2d')!;
  g.scale(FINE, FINE);
  // Whatever is in the room decides which stretch of floor it has, so it keeps it.
  const lot = [...JSON.stringify(field)].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 997, 7);
  const bare = paintGround(W, H, RIM, PX * FINE, color, lot, kit.grain);
  const texture = new CanvasTexture(sheet);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  const heights = field.elevation ?? [];
  const steps = (i: number) => heights[i] ?? 0;
  const { geometry, owner } = buildGround(W, H, heights);
  const painted = (from: HTMLCanvasElement) => {
    const t = new CanvasTexture(from);
    t.colorSpace = SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  };
  const courses = painted(paintCourses(color, kit.grain));
  courses.wrapS = courses.wrapT = RepeatWrapping;
  const cliff = paint('#ffffff');
  cliff.map = courses;
  /** Ground as `map` paints it. */
  const earth = (map: Texture, tint = '#ffffff') =>
    new MeshStandardMaterial({ map, color: tint, roughness: 0.95 });
  const top = earth(texture);
  if (!field.plated) {
    // The joints between the stones, felt as well as seen. Same painting, wider than the board.
    top.bumpMap = new CanvasTexture(bare);
    top.bumpMap.repeat.set(W / (W + 2 * RIM), H / (H + 2 * RIM));
    top.bumpMap.offset.set(RIM / (W + 2 * RIM), RIM / (H + 2 * RIM));
    top.bumpScale = 2;
  }
  const land = new Mesh(geometry, [top, cliff]);
  land.castShadow = land.receiveShadow = true;
  scene.add(land);
  const lowest = Math.min(0, ...heights) * LIFT;
  const highest = Math.max(0, ...heights) * LIFT;
  // Dimmer than the board itself: it is scenery, and nobody can stand on it.
  const around = painted(bare);
  const rim = new Mesh(buildRim(W, H, 0.7 - lowest), [
    earth(around, '#8c8c8c'),
    paint(mix(color('line'), '#6f6455', 0.4)),
  ]);
  rim.receiveShadow = true;
  put(scene, rim, at(0, -0.012, 0));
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
  const stone = mix(color('bone-dim'), '#ffffff', 0.35);
  /** The pack's weeds are the green of a toy. */
  const tint = (name: string) => (name.endsWith('weeds') ? '#b39a62' : stone);
  const solid = (x: number, y: number) => x >= 0 && x < W && wallSet.has(y * W + x);
  const walls = new Map<number, Mesh>();
  const props = new Map<number, Group>();
  for (let i = 0; i < W * H; i++) {
    const cx = (i % W) + 0.5;
    const cz = Math.floor(i / W) + 0.5;
    if (wallSet.has(i)) {
      const [x, y] = [i % W, Math.floor(i / W)];
      const [across, along] = [
        solid(x - 1, y) || solid(x + 1, y),
        solid(x, y - 1) || solid(x, y + 1),
      ];
      // A lone block is a pillar, a straight run a wall, and anything thicker a fall of rock.
      const wall =
        across && along
          ? kit.model(
              'rubble_half',
              stone,
              1.3,
              WALL + grain(i) * 0.3,
              Math.floor(grain(i, 1) * 4) * (Math.PI / 2),
            )
          : across || along
            ? kit.model('wall_half', stone, 1, WALL + 0.1, across ? 0 : Math.PI / 2)
            : kit.model('pillar', stone, 0.86, WALL + 0.35, (grain(i) * Math.PI) / 4);
      put(scene, wall, at(cx, steps(i) * LIFT, cz));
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
        (puff.material as MeshStandardMaterial).transparent = true;
        (puff.material as MeshStandardMaterial).opacity = 0.34;
        (puff.material as MeshStandardMaterial).depthWrite = false;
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
      const [name, wide, tall] = ROUGH[Math.floor(grain(i, 2) * ROUGH.length)];
      const nudge = (k: number) => (grain(i, k) - 0.5) * 0.24;
      put(
        prop,
        kit.model(name, tint(name), wide, tall, grain(i, 3) * 7),
        at(nudge(4), 0, nudge(5)),
      );
    } else if (cover.has(i) && field.theme === 'crypt') {
      put(prop, piece(new BoxGeometry(0.5, 0.4, 0.84), '#69655b'), at(0, 0.2, 0));
      // The lid never sits quite straight.
      const askew = at(0, (grain(i, 3) - 0.5) * 0.3, 0);
      put(prop, piece(new BoxGeometry(0.6, 0.1, 0.94), '#858073'), at(0, 0.45, 0), askew);
    } else if (cover.has(i)) {
      const [name, wide, tall] = COVER[Math.floor(grain(i, 2) * COVER.length)];
      put(prop, kit.model(name, stone, wide, tall, (grain(i, 3) - 0.5) * 1.2), at(0, 0, 0));
    } else continue;
    put(scene, prop, at(cx, steps(i) * LIFT, cz));
    props.set(i, prop);
  }

  /* -- what lies about beyond the edge, low enough to see over from any side -- */
  for (const [side, long] of [W, H, W, H].entries())
    for (let at0 = 0.6, k = 0; at0 < long; at0 += 1.6 + grain(k, side) * 2.6, k++) {
      const out = 0.42;
      const [x, z] = [
        [at0, -out],
        [W + out, at0],
        [at0, H + out],
        [-out, at0],
      ][side];
      const [name, wide, tall] = LITTER[Math.floor(grain(k * 7 + side + lot, 6) * LITTER.length)];
      put(scene, kit.model(name, tint(name), wide, tall, grain(k, side + 8) * 7), at(x, -0.03, z));
    }
  if (field.dark)
    scene.traverse((o) => {
      if (o instanceof Light) o.intensity *= 0.55;
    });
  if (!field.vault && !field.rings && !field.dark)
    for (const [x, z] of [
      [-0.42, -0.42],
      [W + 0.42, -0.42],
      [-0.42, H + 0.42],
      [W + 0.42, H + 0.42],
    ]) {
      put(scene, kit.model('column', stone, 0.42, 0.62), at(x, -0.03, z));
      const torch = kit.model('torch_lit', '#ffffff', 0.26, 0.46);
      const lit = torch.material as MeshStandardMaterial;
      lit.emissive.set('#ff7a2a');
      lit.emissiveMap = lit.map;
      put(scene, torch, at(x, 0.5, z));
      put(
        scene,
        new PointLight('#ff9a4a', 3, 5),
        at(x * 0.98 + W * 0.01, 1.3, z * 0.98 + H * 0.01),
      );
    }

  /* -- painting the floor -- */
  let pieces: Piece[] = [];
  let marks: Marks | null = null;

  // Loose plates have gaps between them; ground does not.
  const GAP = field.plated ? 2 : 0;
  const fill = (i: number, name: string, alpha: number) => {
    g.globalAlpha = alpha;
    g.fillStyle = color(name);
    g.fillRect((i % W) * PX + GAP, Math.floor(i / W) * PX + GAP, PX - 2 * GAP, PX - 2 * GAP);
    g.globalAlpha = 1;
  };
  /** A stain with no straight sides, that runs into the ones next to it. */
  const stain = (i: number, name: string, alpha: number) => {
    const [x, y] = [((i % W) + 0.5) * PX, (Math.floor(i / W) + 0.5) * PX];
    g.globalAlpha = alpha;
    g.fillStyle = color(name);
    g.beginPath();
    for (let k = 0; k < 9; k++) {
      const [a, r] = [(k / 9) * Math.PI * 2, PX * (0.44 + 0.16 * grain(i, k + 20))];
      const b = a + Math.PI / 9;
      g.quadraticCurveTo(
        x + Math.cos(a) * r * 1.12,
        y + Math.sin(a) * r * 1.12,
        x + Math.cos(b) * r,
        y + Math.sin(b) * r,
      );
    }
    g.fill();
    g.globalAlpha = 1;
  };
  /** One line round a whole set of squares, and only a trace of the ones inside it. */
  const outline = (set: ReadonlySet<number>, name: string, width: number) => {
    g.strokeStyle = color(name);
    g.lineCap = 'round';
    for (const inner of [true, false]) {
      g.globalAlpha = inner ? 0.28 : 1;
      g.lineWidth = inner ? 1.5 : width;
      g.beginPath();
      for (const i of set) {
        const [x, y] = [i % W, Math.floor(i / W)];
        for (const [ax, ay, bx, by, near] of [
          [0, 0, 1, 0, y > 0 && set.has(i - W)],
          [0, 1, 1, 1, y < H - 1 && set.has(i + W)],
          [0, 0, 0, 1, x > 0 && set.has(i - 1)],
          [1, 0, 1, 1, x < W - 1 && set.has(i + 1)],
        ] as const) {
          if (near !== inner) continue;
          g.moveTo((x + ax) * PX, (y + ay) * PX);
          g.lineTo((x + bx) * PX, (y + by) * PX);
        }
      }
      g.stroke();
    }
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
    g.rect(x + GAP, y + GAP, PX - 2 * GAP, PX - 2 * GAP);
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
  /** Something written across several squares, always the same way up. */
  const write = (i: number, wide: number, text: string, name: string) => {
    const room = wide * PX - 16;
    g.font = `600 27px ${font}`;
    g.textAlign = wide > 1 ? 'left' : 'center';
    g.textBaseline = 'middle';
    g.fillStyle = color(name);
    const x = (i % W) * PX + (wide > 1 ? 10 : PX / 2);
    g.fillText(text, x, (Math.floor(i / W) + 0.5) * PX + 2, wide > 1 ? room : PX - 6);
  };
  /** Blots as spilt, runes as written, and the line that has been drawn through them. */
  const paintPage = ({ page, strokes }: NonNullable<Marks['ink']>) => {
    page.forEach((state, i) => {
      if (state === 'margin') return;
      if (state === 'blot') return stain(i, 'edge', 0.95);
      fill(i, 'bone', state === 'clean' ? 0.05 : 0.16);
      if (state === 'clean') edge(i, 'brass', 3);
      if (state === 'rune') sign(i, '◆', 'violet-lit');
    });
    const mid = (i: number) => [((i % W) + 0.5) * PX, (Math.floor(i / W) + 0.5) * PX] as const;
    g.lineJoin = g.lineCap = 'round';
    for (const [name, w] of [
      ['edge', 20],
      ['verd-lit', 11],
    ] as const) {
      g.strokeStyle = g.fillStyle = color(name);
      g.lineWidth = w;
      for (const line of strokes) {
        g.beginPath();
        line.forEach((i) => g.lineTo(...mid(i)));
        g.stroke();
        g.beginPath();
        g.arc(...mid(line[0]), w * 0.9, 0, 7);
        g.fill();
      }
    }
    // The quill.
    g.strokeStyle = color('brass-lit');
    g.lineWidth = 6;
    g.beginPath();
    g.arc(...mid(strokes[strokes.length - 1].slice(-1)[0]), 20, 0, 7);
    g.stroke();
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

  /** A slab says what it will bear, and looks it. */
  const paintSlabs = (slabs: SpanView['slabs']) => {
    slabs.forEach(({ state, bears = 0, wedged }, i) => {
      if (state === 'bank') return;
      if (state === 'fallen') return fill(i, 'edge', 1);
      fill(i, 'bone', [0.05, 0.12, 0.2][Math.min(2, bears)]);
      if (bears < 2) {
        g.strokeStyle = color('edge');
        g.lineWidth = bears ? 3 : 7;
        g.beginPath();
        const [x, y] = [(i % W) * PX, Math.floor(i / W) * PX];
        const at = (n: number) => 0.12 + 0.76 * grain(i * 7 + n);
        for (let k = 0; k < (bears ? 1 : 3); k++) {
          g.moveTo(x + at(k) * PX, y);
          g.lineTo(x + at(k + 3) * PX, y + PX * 0.45);
          g.lineTo(x + at(k + 6) * PX, y + PX);
        }
        g.stroke();
      }
      if (wedged) edge(i, 'brass', 6);
    });
  };
  const signSlabs = (slabs: SpanView['slabs']) =>
    slabs.forEach(({ state, bears = 0 }, i) => {
      if (state === 'slab')
        sign(
          i,
          String(bears),
          marks?.provoke.has(i) ? 'bone' : ['oxblood-lit', 'brass-lit', 'bone'][Math.min(2, bears)],
        );
    });

  /** One loose slab: dressed once, and knocked about since. */
  const slab = (i: number) => {
    const [x, y] = [(i % W) * PX, Math.floor(i / W) * PX];
    g.fillStyle = color('edge');
    g.fillRect(x, y, PX, PX);
    const face = mix(color('slab-2'), '#94897a', 0.3 + grain(i) * 0.16);
    const nick = (k: number) => 3 + 9 * grain(i, k) ** 2;
    const trace = (inset: number, shift: number) => {
      const [a, b] = [inset, PX - inset];
      g.beginPath();
      for (const [k, [cx, cy, dx, dy]] of [
        [a, a, 1, 1],
        [b, a, -1, 1],
        [b, b, -1, -1],
        [a, b, 1, -1],
      ].entries()) {
        const n = nick(k);
        const ends = [
          [cx, cy + dy * n],
          [cx + dx * n * 1.3, cy],
        ];
        for (const [px, py] of k % 2 ? ends.reverse() : ends) g.lineTo(x + px, y + py + shift);
      }
      g.closePath();
    };
    for (const [inset, shift, fill] of [
      [2, 0, mix(face, '#000000', 0.35)],
      [3, -1, mix(face, '#e6dcc6', 0.28)],
      [5, 1, face],
    ] as const) {
      trace(inset, shift);
      g.fillStyle = fill;
      g.fill();
    }
    roughen(g, kit.grain.stone, 170, grain(i, 6) * 500, grain(i, 7) * 500, grain(i, 8) * 360);
    g.strokeStyle = mix(face, '#000000', 0.16);
    g.lineWidth = 1.5;
    trace(12, 0);
    g.stroke();
  };

  const paintFloor = () => {
    const edgePx = RIM * PX * FINE;
    g.drawImage(bare, edgePx, edgePx, sheet.width, sheet.height, 0, 0, W * PX, H * PX);
    for (let i = 0; i < W * H; i++) {
      if (field.plated) slab(i);
      const kind = hazard.get(i);
      if (wallSet.has(i)) stain(i, 'edge', 0.6);
      else if (kind === 'emberVent') stain(i, 'brass', 0.5);
      else if (kind === 'noxiousGas') stain(i, 'verd', 0.5);
      else if (kind === 'spikePit') stain(i, 'edge', 0.9);
      else if (difficult.has(i)) stain(i, 'edge', 0.42);
      else if (cover.has(i)) stain(i, 'edge', 0.3);
    }
    if (!field.plated) {
      // Where four squares meet: enough to count by.
      g.strokeStyle = color('bone');
      g.lineWidth = 1.5;
      g.globalAlpha = 0.1;
      g.beginPath();
      for (let x = 1; x < W; x++) g.rect(x * PX, 0, 0, H * PX);
      for (let y = 1; y < H; y++) g.rect(0, y * PX, W * PX, 0);
      g.stroke();
      g.globalAlpha = 0.5;
      g.lineWidth = 2;
      g.beginPath();
      for (let y = 1; y < H; y++)
        for (let x = 1; x < W; x++) {
          g.moveTo(x * PX - 6, y * PX);
          g.lineTo(x * PX + 6, y * PX);
          g.moveTo(x * PX, y * PX - 6);
          g.lineTo(x * PX, y * PX + 6);
        }
      g.stroke();
      g.globalAlpha = 1;
    }
    if (marks?.plates) paintPlates(marks.plates);
    if (marks?.slabs) paintSlabs(marks.slabs);
    if (marks?.ink) paintPage(marks.ink);
    for (const i of marks?.market ? litBy(marks.market) : []) fill(i, 'brass-lit', 0.42);
    for (const s of marks?.words ?? []) {
      if (s.wide > 1) for (let k = 0; k < s.wide; k++) fill(s.square + k, 'edge', 0.5);
      write(s.square, s.wide, s.text, s.color);
    }
    for (const s of marks?.signs ?? []) stain(s.square, 'edge', 0.5);
    for (const s of marks?.signs ?? []) sign(s.square, s.text, s.color);
    if (marks) {
      const m = marks;
      const each = (s: ReadonlySet<number>, f: (i: number) => void) =>
        s.forEach((i) => !wallSet.has(i) && f(i));
      each(m.zone, (i) => fill(i, 'violet', 0.5));
      outline(m.zone, 'violet-lit', 4);
      each(m.danger, (i) => stripes(i, 'oxblood', 20, 8, -1));
      each(m.threat, (i) => fill(i, 'oxblood', 0.42));
      each(m.reach, (i) => {
        if (m.provoke.has(i)) {
          stripes(i, 'brass', 14, 4, 1);
          if (field.plated) edge(i, 'brass', 4);
        } else {
          fill(i, 'verd', 0.4);
          if (field.plated) edge(i, 'verd-lit', 4);
        }
      });
      if (!field.plated) outline(m.reach, 'verd-lit', 5);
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
          g.lineWidth = field.span ? w / 2 : w; // thin enough to read the numbers over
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
      if (m.slabs) signSlabs(m.slabs);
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
    body.scale.y = f.asleep && !f.joints.has('armR') ? 0.5 : 1;
    body.rotation.set(-fall * (Math.PI / 2) + f.pitch, 0, f.sway);
    body.position.set(f.side, fall * 0.3 + f.hop, fall * 0.7 + f.push);
    for (const [name, sign] of [
      ['legA', 1],
      ['legB', -1],
    ] as const)
      for (const o of f.joints.get(name) ?? []) o.rotation.x = sign * f.stride * f.gait;
    for (const o of f.joints.get('armR') ?? []) o.rotation.x = f.armR - f.stride * f.gait * 0.5;
    for (const o of f.joints.get('armL') ?? []) o.rotation.x = f.armL + f.stride * f.gait * 0.5;
    for (const o of f.joints.get('jaw') ?? []) o.rotation.x = 0.1 + f.jaw;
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
          asleep: !!p.asleep,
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
      if (foe && !p.down && !p.asleep) f.facing = bearing(here, mid(foe));
      f.asleep = !!p.asleep;
      f.down = p.down || (f.asleep && f.joints.has('armR'));
      if (fresh || !lively) {
        f.face = f.facing;
        f.tip = f.down ? 1 : 0;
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

  const effects = makeEffects(scene, track, kit.fire);
  /** The same colours, but what is made of stone looks it. */
  const dressed = (name: string) =>
    name === 'line-lit' || name === 'slab-2' ? mix(color(name), '#94897a', 0.5) : color(name);
  const setPlates = field.plated && makePlates(scene, texture, W, H, dressed('line-lit'), track);
  if (field.span) makeRopes(scene, W, H, dressed);
  const mirrors = field.hall && makeMirrors(scene, W, field.hall, dressed, track);
  const rings = field.rings && makeRings(scene, field.rings, dressed, track);
  const vault = field.vault && makeVault(scene, texture, W, H, dressed, track);
  const faces = field.faces && makeFaces(scene, W, field.faces, dressed);
  const hoard = field.hoard && makeHoard(scene, W, H, dressed);
  const camp = field.camp && makeCamp(scene, W, track);
  const forge = field.forge && makeForge(scene, W);
  const market = field.market && makeMarket(scene, W);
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
    const squares = (e.area?.squares ?? []).filter((s) => !wallSet.has(s.y * W + s.x));
    const breath =
      (e.form === 'cone' || e.form === 'line') && billows(type) && squares.length ? type! : null;
    const wind = (breath ? 420 : 230) * pace;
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
    const pour = 1150 * pace;
    if (breath && !arms) {
      // Rear back, then lean into it with the jaws wide for as long as it lasts.
      track(0, wind, (t) => {
        from.pitch = -0.32 * Math.sin((t * Math.PI) / 2);
        from.flap = 0.7 * t;
        from.jaw = 0.15 * t;
      });
      track(
        wind,
        pour * 0.75,
        (t) => {
          const out = Math.min(1, t * 7) * Math.min(1, (1 - t) * 4);
          from.pitch = -0.32 * Math.max(0, 1 - t * 7) + 0.2 * out;
          from.push = 0.12 * out;
          from.flap = 0.7 - 0.9 * out;
          from.jaw = 0.55 * out;
        },
        () => Object.assign(from, REST),
      );
    } else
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
    if (breath) {
      const jaw = from.joints.get('jaw')?.[0];
      effects.breath(
        () => jaw?.localToWorld(at(0, -0.02, 0.24)) ?? over(p, from.tall * 0.7),
        squares.map(spot),
        breath,
        start,
        pour,
      );
      if (squares.length > 12)
        track(start, pour * 0.6, (t) => {
          jolt = t < 1 ? Math.sin(t * 90) * 0.035 * (1 - t) : 0;
        });
      return { impact: start + pour * 0.3, total: start + pour * 0.8 };
    }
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
      const inside = [-0.4, W + 0.4].every((x) =>
        [0, H + 0.4].every((z) =>
          [
            lowest - 0.7,
            highest + (z > 0 ? 1.2 : field.vault ? DOOR : field.market ? 1.75 : 1.2),
          ].every((y) => {
            const p = at(x, y, z).project(camera);
            // The names over the heads in the back row need room too.
            return Math.abs(p.x) < 0.985 && p.y > -0.985 && p.y < 0.84;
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
      const m = wall.material as MeshStandardMaterial;
      if (m.transparent === hides) continue;
      m.transparent = hides;
      m.opacity = hides ? 0.32 : 1;
      m.depthWrite = !hides;
      m.needsUpdate = true;
      wall.castShadow = !hides;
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
    sun.position.copy(home).add(at(Math.sin(angle - 0.6) * 18, 22, Math.cos(angle - 0.6) * 18));
    sun.target.position.copy(home);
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
      if (setPlates && next.slabs)
        setPlates(
          next.slabs.map(({ state }) =>
            state === 'bank' ? 'open' : state === 'fallen' ? 'broken' : 'held',
          ),
          lively,
        );
      mirrors?.show(next, lively);
      if (rings && next.lock) rings.show(next.lock.rings, next.lock.ghosts, lively);
      if (vault && next.vault) vault.show(next.vault, lively);
      if (faces && next.faces) faces.show(next.faces);
      if (hoard && next.hoard) hoard.show(next.hoard);
      if (camp && next.camp) camp.show(next.camp, lively);
      if (forge && next.forge) forge.show(next.forge);
      if (market && next.market) market.show(next.market);
      dirtyFloor = dirtyWalls = true;
      redraw();
    },
    pick(clientX, clientY) {
      point(clientX, clientY);
      const face = ray.intersectObject(land, false)[0]?.faceIndex;
      // What stands on the ground is in front of the squares behind it.
      const over =
        mirrors?.under(ray) ??
        (rings || vault || faces || hoard || camp || forge || market || undefined)?.under(ray);
      const i = over ?? (face == null ? null : owner[face >> 1]);
      let id: string | null = null;
      let best = Infinity;
      for (const [key, f] of figures) {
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
      // Upright: party at the near end. The vault is read from the front, whatever the screen.
      quarters = canvas.clientWidth < canvas.clientHeight && !field.vault && !field.faces ? -1 : 0;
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
      // Now, not next frame: a resized canvas is blank until it is drawn on.
      redraw();
      cancelAnimationFrame(frame);
      step();
    },
    dispose() {
      cancelAnimationFrame(frame);
      canvas.removeEventListener('webglcontextlost', onLost);
      if (die) {
        scene.add(die.root);
        die.dispose();
      }
      discard(scene);
      for (const t of [texture, around, courses, top.bumpMap]) t?.dispose();
      light.dispose();
      effects.dispose();
      renderer.dispose();
    },
  };
  handle.resize();
  handle.reset();
  angle = (quarters * Math.PI) / 2; // open already facing the right way
  return handle;
}
