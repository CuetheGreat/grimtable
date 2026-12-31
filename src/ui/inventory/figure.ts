/**
 * The adventurer as a painted miniature: a small procedural three.js model on a round base, in
 * muted paint and real metal, wearing exactly what the character has equipped. Loaded on
 * demand by InventoryPanel, so three.js stays out of the first page load. Draws only when
 * something changes; there is no idle loop.
 *
 * @module ui/inventory/figure
 */

import {
  BufferGeometry,
  CapsuleGeometry,
  CatmullRomCurve3,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DirectionalLight,
  ExtrudeGeometry,
  Group,
  HemisphereLight,
  IcosahedronGeometry,
  LatheGeometry,
  Mesh,
  type Material,
  NeutralToneMapping,
  Object3D,
  PCFShadowMap,
  PerspectiveCamera,
  PMREMGenerator,
  Scene,
  Shape,
  SphereGeometry,
  SplineCurve,
  TorusGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import type { GearSlot } from '../../game/loot/equipment';
import { grow, type Inks, sculptsHave } from '../board3d/sculpts';
import { hasTones, TONES } from './complexion';
import { BRASS, DARK_STEEL, GLOW, paint, STEEL } from './paint';

export { paint } from './paint';

/** What the miniature shows. Item names are the game's own; unknown ones are simply not drawn. */
export interface FigureSpec {
  species: string;
  /** A name from `TONES`; without one, the species' usual skin. */
  complexion?: string;
  cls: string;
  /** Mundane pieces, by SRD name in lowercase ("greatsword", "chain mail"). */
  weapon?: string;
  ranged?: string;
  armor?: string;
  shield: boolean;
  /** Slots whose piece carries an enchantment: these glow. */
  magic: GearSlot[];
  /** Worn trinkets, by item name. */
  cloak?: string;
  gloves?: string;
  boots?: string;
  rings: number;
  accessories: string[];
  /** Colours that replace the species' and class's own, for monsters built on this body. */
  skin?: string;
  cloth?: string;
  base?: string;
}

export interface FigureHandle {
  dress: (spec: FigureSpec) => void;
  /** Turn to show the front or the back. */
  face: (side: 'front' | 'back') => void;
  /** Turn by hand, in radians. */
  turnBy: (angle: number) => void;
  resize: () => void;
  dispose: () => void;
}

/** Where a slot sits on the body, in canvas pixels. */
export type Project = (slot: GearSlot) => { x: number; y: number };

const CLASS_CLOTH: Record<string, string> = {
  Barbarian: '#9a5f33',
  Bard: '#93508a',
  Cleric: '#d9cfae',
  Druid: '#5f7f45',
  Fighter: '#ab4431',
  Monk: '#cc8436',
  Paladin: '#4a70a3',
  Ranger: '#41704f',
  Rogue: '#4b5563',
  Sorcerer: '#b23c55',
  Warlock: '#614588',
  Wizard: '#435da3',
};

interface Build {
  height: number;
  width: number;
  head: number;
  skin: string;
  hair?: string;
}
const HUMAN: Build = { height: 1, width: 1, head: 1, skin: '#c98d63', hair: '#4a2f20' };
const SPECIES: Record<string, Build> = {
  Dwarf: { height: 0.8, width: 1.2, head: 1.08, skin: '#d39a72', hair: '#b4562a' },
  Elf: { height: 1.02, width: 0.9, head: 0.95, skin: '#e0b48c', hair: '#d8c27a' },
  Gnome: { height: 0.74, width: 0.92, head: 1.1, skin: '#d6a27c', hair: '#e8e2d0' },
  Goliath: { height: 1.12, width: 1.2, head: 0.98, skin: '#a3a49b' },
  Halfling: { height: 0.76, width: 0.95, head: 1.08, skin: '#d9a378', hair: '#7a4a26' },
  Orc: { height: 1.06, width: 1.16, head: 1.02, skin: '#7d9a5e', hair: '#25231f' },
  Dragonborn: { height: 1.07, width: 1.12, head: 1, skin: '#b5613c' },
  Goblin: { height: 0.84, width: 0.92, head: 1.16, skin: '#6f7d45' },
  Undead: { height: 1, width: 0.82, head: 0.98, skin: '#b9b196' },
  Tiefling: { height: 1.01, width: 0.95, head: 0.97, skin: '#b0505a', hair: '#2b2230' },
};

const LEATHER = '#8b5a34';
const DARK_LEATHER = '#5b3c26';
const WOOD = '#8a6238';
const BONE = '#efe9d6';
export const HORN = '#cfc4a4';
/** What a miniature's base is topped with. */
export const GROUND = '#5d584d';
/** The rim of a base, by whose side its miniature is on. */
export const OURS = '#d6ccb2';
export const THEIRS = '#8f3327';

const GILT = '#d2a548';
/** What each robed class wears over its robe: the sculpt, its colour, and its embroidery. */
const VESTMENTS: Record<string, [name: string, color: string, trim?: string][]> = {
  Cleric: [
    ['stole', '#97352b', GILT],
    ['sunburst', BRASS],
  ],
  Druid: [
    ['pelt', '#6d4a2d', '#b08a5c'],
    ['brooch', BRASS],
  ],
  Sorcerer: [
    ['collar', '#4a1826', GILT],
    ['brooch', BRASS],
  ],
  Warlock: [
    ['cowl', '#2c2140'],
    ['brooch', BRASS],
  ],
  Wizard: [
    ['mantle', '#22325f', GILT],
    ['brooch', BRASS],
  ],
};
const ROBED = new Set(Object.keys(VESTMENTS));
const HEAVY = new Set(['plate armor', 'splint armor', 'chain mail', 'ring mail']);
const LIGHT = new Set(['leather armor', 'studded leather armor', 'padded armor', 'hide armor']);

export const shade = (color: string, k: number) =>
  `#${new Color(color).multiplyScalar(k).getHexString()}`;

/** `color` with `k` of `other` mixed in. */
const tint = (color: string, other: string, k: number) =>
  `#${new Color(color).lerp(new Color(other), k).getHexString()}`;

export const at = (x: number, y: number, z: number) => new Vector3(x, y, z);

/** One painted piece. */
export function piece(geometry: BufferGeometry, color: string, magic = false): Mesh {
  const mesh = new Mesh(geometry, paint(color, magic));
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

/**
 * Light a scene the way a tabletop is: one lamp that throws shadows over `reach` units around its
 * target, a little from above, and a room for the metal to reflect.
 */
export function lightUp(renderer: WebGLRenderer, scene: Scene, reach: number) {
  renderer.toneMapping = NeutralToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  const lamp = new DirectionalLight('#ffe9cc', 2.5);
  lamp.castShadow = true;
  lamp.shadow.mapSize.setScalar(2048);
  lamp.shadow.radius = 3;
  lamp.shadow.normalBias = 0.02;
  const view = lamp.shadow.camera;
  view.left = view.bottom = -reach;
  view.right = view.top = reach;
  scene.add(lamp, lamp.target, new HemisphereLight('#dfe8ff', '#4a3d30', 0.55));
  const maker = new PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const reflected = maker.fromScene(room, 0.04);
  room.dispose();
  maker.dispose();
  scene.environment = reflected.texture;
  scene.environmentIntensity = 0.32;
  return {
    lamp,
    dispose() {
      reflected.dispose();
      lamp.dispose();
    },
  };
}

export function put<T extends Object3D>(parent: Object3D, child: T, p: Vector3, turn?: Vector3): T {
  child.position.copy(p);
  if (turn) child.rotation.set(turn.x, turn.y, turn.z);
  parent.add(child);
  return child;
}

/**
 * A named hinge at `p`. `child` keeps its parent's coordinates, so parts built in place can be
 * hung from it unchanged and then swung by rotating the hinge.
 */
export function hinge(parent: Object3D, name: string, p: Vector3): { hinge: Group; child: Group } {
  const h = put(parent, new Group(), p);
  h.name = name;
  return { hinge: h, child: put(h, new Group(), p.clone().negate()) };
}

/** Move every point of a shape. */
export function shape<T extends BufferGeometry>(geometry: T, move: (v: Vector3) => void): T {
  const p = geometry.getAttribute('position');
  const v = new Vector3();
  for (let i = 0; i < p.count; i++) {
    move(v.fromBufferAttribute(p, i));
    p.setXYZ(i, v.x, v.y, v.z);
  }
  geometry.computeVertexNormals();
  return geometry;
}
/** A rounded lump whose surface is pushed in and out: `move` gets each direction from its middle. */
export const lump = (detail: number, move: (v: Vector3) => void) => {
  const ball = new SphereGeometry(1, detail, Math.round(detail * 0.75));
  ball.deleteAttribute('uv');
  ball.deleteAttribute('normal');
  return shape(mergeVertices(ball, 1e-4), move); // welded, or a seam shows down one side
};

/** A rounded rod from `a` to `b`, `r` thick at `a` and `end` at `b`, with `swell` more between. */
export function limb(
  parent: Object3D,
  a: Vector3,
  b: Vector3,
  r: number,
  color: string,
  magic = false,
  end = r,
  swell = 0,
) {
  const along = b.clone().sub(a);
  const long = along.length();
  const rod = new CapsuleGeometry(r, long, 5, 14, swell ? 6 : 1);
  if (end !== r || swell)
    shape(rod, (v) => {
      const t = Math.max(0, Math.min(1, v.y / long + 0.5));
      const k = 1 + (end / r - 1) * t + swell * Math.sin(Math.PI * t ** 0.7);
      v.set(v.x * k, v.y, v.z * k);
    });
  const mesh = piece(rod, color, magic);
  mesh.quaternion.setFromUnitVectors(at(0, 1, 0), along.normalize());
  mesh.position.copy(a).add(b).multiplyScalar(0.5);
  parent.add(mesh);
}

/** A rounded, tapering body along a smooth line through `points`, as thick at each as `radii` says. */
export function tube(
  parent: Object3D,
  points: Vector3[],
  radii: number[],
  color: string,
  ridge = 0,
): Mesh {
  const line = new CatmullRomCurve3(points);
  const [along, round] = [points.length * 10, 16];
  const g = new TubeGeometry(line, along, 1, round);
  let n = 0;
  const middle = new Vector3();
  shape(g, (v) => {
    const t = Math.floor(n++ / (round + 1)) / along;
    const k = line.getUtoTmapping(t, 0) * (radii.length - 1);
    const i = Math.min(radii.length - 2, Math.floor(k));
    const r = radii[i] + (radii[i + 1] - radii[i]) * (k - i);
    const close = Math.sqrt(Math.max(0, Math.min(1, t * 12, (1 - t) * 12)));
    line.getPointAt(t, middle);
    v.sub(middle)
      .multiplyScalar(r * close * (1 + ridge * Math.sin(t * along * 1.9)))
      .add(middle);
  });
  const mesh = piece(g, color);
  parent.add(mesh);
  return mesh;
}

/** A flat cut-out with a little thickness, centred on z = 0. */
export function plate(
  points: [number, number][],
  depth: number,
  color: string,
  magic = false,
): Mesh {
  const shape = new Shape(points.map(([x, y]) => new Vector2(x, y)));
  const bevel = Math.min(0.008, depth / 3); // a worn edge, which is what catches the light
  const g = new ExtrudeGeometry(shape, {
    depth: depth - 2 * bevel,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelOffset: -bevel,
    bevelSegments: 1,
  });
  return piece(g.translate(0, 0, bevel - depth / 2), color, magic);
}

/** Turned on a lathe, smoothly through `profile`. `folds` hangs it like cloth, deeper lower down. */
export function turned(profile: [number, number][], color: string, magic = false, folds = 0): Mesh {
  const line = new SplineCurve(profile.map(([r, y]) => new Vector2(r, y)));
  const g = new LatheGeometry(
    line.getPoints(profile.length * 4).map((p) => p.setX(Math.max(0, p.x))),
    folds ? 72 : 28,
  );
  return piece(folds ? hang(g, folds) : g, color, magic);
}
/** Let a round of cloth fall in folds, `deep` at its foot and gone by its top. */
function hang(g: BufferGeometry, deep: number): BufferGeometry {
  g.computeBoundingBox();
  const { min, max } = g.boundingBox!;
  return shape(g, (v) => {
    const a = Math.atan2(v.x, v.z);
    const low = ((max.y - v.y) / (max.y - min.y)) ** 1.5;
    const k =
      1 + deep * low * (Math.sin(a * 9 + 1.3 * Math.sin(a * 2)) + 0.5 * Math.sin(a * 5 + 2));
    v.set(v.x * k, v.y, v.z * k);
  });
}

/* -- weapons: grip at the origin, business end up -- */

const rod = (g: Object3D, from: number, to: number, r = 0.022, color = WOOD) =>
  limb(g, at(0, from, 0), at(0, to, 0), r, color);

function sword(length: number, width: number, magic: boolean, curve = 0): Group {
  const g = new Group();
  const w = width / 2;
  rod(g, -0.13, 0.05, 0.02, DARK_LEATHER);
  put(g, piece(new SphereGeometry(0.032, 10, 8), BRASS), at(0, -0.16, 0));
  put(
    g,
    piece(new CapsuleGeometry(0.018, width * 2, 4, 8), BRASS),
    at(0, 0.07, 0),
    at(0, 0, Math.PI / 2),
  );
  const blade: [number, number][] = [
    [-w, 0.08],
    [w, 0.08],
    [w + curve, 0.08 + length * 0.55],
    [curve * 0.4, 0.08 + length],
    [-w + curve, 0.08 + length * 0.55],
  ];
  g.add(plate(blade, 0.022, STEEL, magic));
  return g;
}

function axeHead(size: number, magic: boolean, flip = 1): Mesh {
  return plate(
    [
      [0, -size * 0.3],
      [flip * size, -size * 0.75],
      [flip * size * 1.2, 0],
      [flip * size, size * 0.75],
      [0, size * 0.3],
    ],
    0.03,
    STEEL,
    magic,
  );
}

function polearm(head: Mesh[], base = 0.86): Group {
  const g = new Group();
  rod(g, -0.92, base);
  for (const h of head) put(g, h, at(h.position.x, base + h.position.y, 0));
  return g;
}

const spike = (h: number, magic: boolean, r = 0.045) =>
  piece(new ConeGeometry(r, h, 4), STEEL, magic);

function lifted(mesh: Mesh, y: number, x = 0): Mesh {
  mesh.position.set(x, y, 0);
  return mesh;
}

function hafted(length: number, head: Object3D, y = length): Group {
  const g = new Group();
  rod(g, -0.14, length + 0.04);
  put(g, head, at(0, y, 0));
  return g;
}

const block = (w: number, h: number, magic: boolean) =>
  plate(
    [
      [-w, -h],
      [w, -h],
      [w, h],
      [-w, h],
    ],
    h * 1.8,
    DARK_STEEL,
    magic,
  );

/** A sculpted weapon: its haft and grip, then its metal. Null until the sculpts are loaded. */
function armed(name: string, magic: boolean, haft = WOOD): Group | null {
  const key = name.replace(' ', '-');
  const metal = `${key}-metal`;
  if (!sculptsHave(key)) return null;
  const g = new Group();
  grow(g, key, { main: haft, belly: DARK_LEATHER, dark: shade(haft, 0.3) }, null, {
    roughness: 0.7,
    magic: magic && !sculptsHave(metal),
  });
  if (sculptsHave(metal))
    grow(g, metal, { main: STEEL, belly: BRASS, dark: DARK_STEEL }, null, {
      metal: true,
      roughness: 0.3,
      magic,
    });
  return g;
}

/** Plain shapes, for when the sculpts could not be loaded. */
const PLAIN: Record<string, (magic: boolean) => Group> = {
  dagger: (m) => sword(0.3, 0.05, m),
  shortsword: (m) => sword(0.5, 0.065, m),
  scimitar: (m) => sword(0.62, 0.07, m, 0.07),
  rapier: (m) => sword(0.78, 0.034, m),
  longsword: (m) => {
    if (!sculptsHave('blade')) return sword(0.76, 0.075, m);
    const g = new Group();
    const plain = (c: string) => ({ main: c, belly: c, dark: c });
    grow(g, 'blade', plain(STEEL), null, { metal: true, roughness: 0.25, magic: m });
    grow(g, 'hilt', plain(BRASS), null, { metal: true, roughness: 0.38 });
    grow(g, 'grip', plain(DARK_LEATHER), null, { roughness: 0.6 });
    return g;
  },
  greatsword: (m) => sword(1.02, 0.105, m),
  handaxe: (m) => hafted(0.36, axeHead(0.12, m)),
  battleaxe: (m) => hafted(0.58, axeHead(0.18, m)),
  greataxe: (m) => {
    const g = hafted(0.86, axeHead(0.2, m));
    put(g, axeHead(0.2, m, -1), at(0, 0.86, 0));
    return g;
  },
  'light hammer': (m) => hafted(0.34, block(0.08, 0.045, m)),
  warhammer: (m) => hafted(0.6, block(0.12, 0.06, m)),
  maul: (m) => hafted(0.84, block(0.17, 0.1, m)),
  'war pick': (m) => {
    const head = spike(0.3, m);
    head.rotation.z = -Math.PI / 2;
    return hafted(0.55, head);
  },
  mace: (m) => hafted(0.46, piece(new IcosahedronGeometry(0.09), DARK_STEEL, m)),
  morningstar: (m) => {
    const ball = new Group();
    ball.add(piece(new SphereGeometry(0.075, 12, 10), DARK_STEEL, m));
    for (let i = 0; i < 6; i++) {
      const s = spike(0.09, m, 0.022);
      const a = (i / 6) * Math.PI * 2;
      put(ball, s, at(Math.sin(a) * 0.1, Math.cos(a) * 0.1, 0), at(0, 0, -a));
    }
    return hafted(0.5, ball);
  },
  flail: (m) => {
    const g = hafted(0.44, new Group());
    for (let i = 0; i < 3; i++) {
      put(
        g,
        piece(new TorusGeometry(0.022, 0.008, 6, 10), DARK_STEEL),
        at(-0.05 - i * 0.045, 0.45 - i * 0.03, 0),
      );
    }
    put(g, piece(new IcosahedronGeometry(0.08), DARK_STEEL, m), at(-0.2, 0.32, 0));
    return g;
  },
  club: () => hafted(0.34, piece(new CapsuleGeometry(0.045, 0.2, 4, 8), WOOD), 0.28),
  greatclub: () => hafted(0.66, piece(new CapsuleGeometry(0.075, 0.42, 4, 8), WOOD), 0.5),
  quarterstaff: () => polearm([lifted(piece(new SphereGeometry(0.04, 10, 8), BRASS), 0)], 0.72),
  sickle: (m) => {
    const hook = piece(new TorusGeometry(0.13, 0.016, 6, 16, Math.PI * 1.15), STEEL, m);
    hook.rotation.z = -0.5;
    return hafted(0.18, hook, 0.32);
  },
  spear: (m) => polearm([lifted(spike(0.22, m), 0.1)]),
  pike: (m) => polearm([lifted(spike(0.22, m), 0.1)], 1.18),
  lance: (m) => polearm([lifted(spike(0.16, m), 0.07)], 1.18),
  javelin: (m) => polearm([lifted(spike(0.16, m, 0.03), 0.07)], 0.6),
  trident: (m) =>
    polearm([-0.09, 0, 0.09].map((x) => lifted(spike(x ? 0.2 : 0.26, m, 0.026), 0.12, x))),
  glaive: (m) =>
    polearm(
      [
        plate(
          [
            [-0.03, 0],
            [0.05, 0],
            [0.09, 0.22],
            [0.02, 0.44],
            [-0.03, 0.2],
          ],
          0.024,
          STEEL,
          m,
        ),
      ],
      0.7,
    ),
  halberd: (m) => polearm([lifted(axeHead(0.17, m), 0), lifted(spike(0.24, m, 0.03), 0.18)], 0.74),
  whip: () => {
    const g = new Group();
    rod(g, -0.1, 0.08, 0.02, DARK_LEATHER);
    for (const r of [0.09, 0.12])
      put(g, piece(new TorusGeometry(r, 0.012, 6, 20), LEATHER), at(-0.02, -0.04, 0.03));
    return g;
  },
};

export const MELEE: typeof PLAIN = Object.fromEntries(
  Object.entries(PLAIN).map(([name, plain]) => [name, (m) => armed(name, m) ?? plain(m)]),
);

function rangedWeapon(name: string, magic: boolean): { model: Group; onBack: boolean } {
  const model = new Group();
  const [sculpt, size] = name.includes('crossbow')
    ? ['crossbow', name.startsWith('hand') ? 0.62 : name.startsWith('heavy') ? 1.15 : 1]
    : [/^(short|long)bow$|musket|pistol|blowgun/.test(name) ? name : 'pouch', 1];
  const made = armed(sculpt, magic);
  if (made) {
    made.scale.setScalar(size);
    if (sculpt.endsWith('tbow') || sculpt === 'longbow') made.position.x = -0.3;
    model.add(made);
    return { model, onBack: sculpt !== 'pouch' && sculpt !== 'pistol' };
  }
  if (name.endsWith('bow') && !name.includes('cross')) {
    const r = name === 'longbow' ? 0.56 : 0.42;
    const arc = piece(new TorusGeometry(r, 0.02, 6, 24, Math.PI * 0.8), WOOD, magic);
    arc.rotation.z = -Math.PI * 0.4;
    model.add(arc);
    const half = Math.sin(Math.PI * 0.4) * r;
    const x = Math.cos(Math.PI * 0.4) * r;
    limb(model, at(x, -half, 0), at(x, half, 0), 0.004, BONE);
    model.position.x = -r * 0.6;
    return { model, onBack: true };
  }
  if (name.includes('crossbow')) {
    const s = name.startsWith('hand') ? 0.6 : 1;
    limb(model, at(0, -0.3 * s, 0), at(0, 0.28 * s, 0), 0.035, WOOD);
    const arms = piece(new TorusGeometry(0.26 * s, 0.018, 6, 18, Math.PI * 0.8), DARK_STEEL, magic);
    put(model, arms, at(0, 0.02 * s, 0), at(0, 0, Math.PI * 0.1));
    return { model, onBack: true };
  }
  model.add(piece(new SphereGeometry(0.07, 10, 8), LEATHER, magic)); // darts, a sling, a bomb: a pouch
  return { model, onBack: false };
}

/* -- the body -- */

const BUCKLE: [number, number][] = [
  [-0.03, -0.027],
  [0.03, -0.027],
  [0.03, 0.027],
  [-0.03, 0.027],
];

/** How much of a bump of width `w` around `m` is felt at `x`. */
const near = (x: number, m: number, w: number) => Math.exp(-(((x - m) / w) ** 2));

/** The skull's own shape, over a unit ball: narrow jaw, brow, sockets, cheekbones, mouth, nose. */
function face(v: Vector3, nose: boolean): void {
  const { x, y, z } = v;
  const side = Math.abs(x);
  const low = Math.max(0, -y);
  let out =
    0.07 * near(y, 0.3, 0.13) * near(side, 0.25, 0.3) -
    0.13 * near(y, 0.08, 0.12) * near(side, 0.36, 0.15) +
    0.05 * near(y, -0.18, 0.16) * near(side, 0.5, 0.16) -
    0.05 * near(y, -0.52, 0.035) * near(side, 0, 0.24) +
    0.05 * near(y, -0.6, 0.06) * near(side, 0, 0.16) +
    0.08 * near(y, -0.85, 0.14) * near(side, 0, 0.2);
  if (nose)
    out +=
      near(side, 0, 0.09 + 0.05 * near(y, -0.24, 0.08)) *
      (0.13 * near(y, 0.0, 0.17) + 0.27 * near(y, -0.2, 0.1));
  v.x = x * (0.84 - 0.3 * low ** 1.6);
  v.y = y * 1.14;
  v.z = z * (z < 0 ? 1.05 - 0.45 * low : 0.96) + out * Math.max(0, z) ** 2;
}

/** Small, set in dark sockets, and catching what light there is. */
export function eyes(parent: Object3D, y: number, z: number, gap: number, r = 0.022): void {
  for (const s of [-1, 1]) {
    put(parent, piece(new SphereGeometry(r, 10, 8), '#1a1512'), at(s * gap, y, z - r * 0.35));
    put(parent, piece(new SphereGeometry(r * 0.62, 10, 8), '#d99a2e'), at(s * gap, y, z + r * 0.2));
  }
}

/** A dragon's, or a dragonborn's: long jaws, teeth, and horns swept back. */
export function dragonHead(color: string): Group {
  const g = new Group();
  const skull = lump(36, (v) => {
    const front = Math.max(0, v.z);
    const thin = 1 - 0.42 * front;
    const brow = 0.02 * Math.max(0, v.y) * Math.max(0, 0.6 - Math.abs(v.z - 0.35));
    v.set(
      v.x * 0.105 * thin,
      v.y * 0.088 * thin + brow - 0.02 * front,
      v.z * (front ? 0.28 : 0.13),
    );
  });
  put(g, piece(skull, color), at(0, 0, 0));
  limb(g, at(0, -0.075, 0.02), at(0, -0.095, 0.22), 0.045, shade(color, 0.5), false, 0.028);
  for (const s of [-1, 1]) {
    for (let k = 0; k < 4; k++)
      put(
        g,
        piece(new ConeGeometry(0.007, 0.034, 5), HORN),
        at(s * (0.05 - k * 0.006), -0.067, 0.12 + k * 0.038),
        at(Math.PI, 0, 0),
      );
    put(g, piece(new SphereGeometry(0.007, 8, 6), '#1a1512'), at(s * 0.024, 0.012, 0.258));
    tube(
      g,
      [at(s * 0.06, 0.06, -0.06), at(s * 0.1, 0.13, -0.2), at(s * 0.12, 0.11, -0.38)],
      [0.03, 0.022, 0.004],
      HORN,
      0.07,
    );
  }
  eyes(g, 0.035, 0.09, 0.076, 0.018);
  return g;
}

interface Face {
  head: string;
  hair?: string;
  /** Hair for a coiled head of it, and the face that goes with that. */
  coiled?: { head?: string; hair: string };
  iris: string;
  /** The head's own proportions. */
  size: [number, number, number];
  extras?: [name: string, color: string, metal?: boolean][];
}
/** How each people's sculpted head is put together. */
const FACES: Record<string, Face> = {
  Human: {
    head: 'man',
    hair: 'man-hair',
    coiled: { head: 'umber', hair: 'coils' },
    iris: '#5d7f92',
    size: [1, 1, 1],
  },
  Dwarf: {
    head: 'dwarf',
    hair: 'man-hair',
    coiled: { hair: 'coils' },
    iris: '#7a5a34',
    size: [1.1, 0.97, 1.05],
    extras: [['clasp', BRASS, true]],
  },
  Elf: {
    head: 'elf',
    hair: 'elf-hair',
    coiled: { hair: 'locs' },
    iris: '#4f8f5e',
    size: [0.93, 1.05, 0.98],
  },
  Gnome: { head: 'gnome', hair: 'gnome-hair', iris: '#3f7fae', size: [1.04, 0.97, 1.02] },
  Goliath: { head: 'goliath', iris: '#8fa9b5', size: [1.05, 1.03, 1.02] },
  Halfling: {
    head: 'halfling',
    hair: 'man-hair',
    coiled: { hair: 'coils' },
    iris: '#6b4a2a',
    size: [1.06, 0.97, 1.02],
  },
  Orc: {
    head: 'orc',
    hair: 'orc-hair',
    iris: '#c2702a',
    size: [1.08, 1.02, 1.04],
    extras: [['tusks', BONE]],
  },
  Tiefling: {
    head: 'tiefling',
    hair: 'elf-hair',
    iris: '#f0b53a',
    size: [0.95, 1.04, 1],
    extras: [['horns', '#4a3a36']],
  },
  Dragonborn: { head: 'drake', iris: '#f07a1e', size: [1, 1, 1] },
};

function sculptHead(species: string, b: Build, skin: Inks, coiled: boolean): Group {
  const g = new Group();
  const f = FACES[species];
  const one = (c: string) => ({ main: c, belly: c, dark: shade(c, 0.25) });
  if (species === 'Dragonborn') {
    grow(g, 'drake', skin, one(HORN), { roughness: 0.5, defines: { SCALES: '95.0' } });
    const slit = { main: '#ffd45a', belly: f.iris, dark: '#120a06' };
    grow(g, 'drake-eyes', slit, null, { roughness: 0.2 });
  } else {
    grow(g, (coiled && f.coiled?.head) || f.head, skin, null, { roughness: 0.62 });
    const eye = {
      main: species === 'Tiefling' ? '#e0a53a' : '#d8d0c0',
      belly: coiled ? '#4a2c18' : f.iris,
      dark: '#0d0b0a',
    };
    grow(g, 'man-eyes', eye, null, { roughness: 0.2 });
  }
  const hair = b.hair && { main: b.hair, belly: shade(b.hair, 2), dark: shade(b.hair, 0.3) };
  if (hair && f.hair) {
    grow(g, (coiled && f.coiled?.hair) || f.hair, hair, null, { roughness: 0.7 });
    if (species === 'Dwarf') grow(g, 'beard', hair, null, { roughness: 0.7 });
  }
  for (const [name, color, metal] of f.extras ?? [])
    grow(g, name, one(color), null, { metal, roughness: 0.4 });
  g.scale.set(...f.size);
  return new Group().add(g);
}

function buildHead(species: string, b: Build): Group {
  const g = new Group();
  if (species === 'Dragonborn') {
    put(g, dragonHead(b.skin), at(0, 0.03, -0.02), at(0.3, 0, 0)).scale.set(1.02, 1.15, 0.95);
    return g;
  }
  const R = 0.135;
  const dead = species === 'Undead';
  const bare = !dead;
  const skull = lump(52, (v) => {
    face(v, bare);
    v.multiplyScalar(R);
  });
  put(g, piece(skull, b.skin), at(0, 0, 0));
  for (const x of [-0.044, 0.044]) {
    if (dead) {
      put(g, piece(new SphereGeometry(0.027, 12, 10), '#14110f'), at(x, 0.01, 0.095));
      put(g, piece(new SphereGeometry(0.006, 8, 6), '#c4d86a', true), at(x, 0.01, 0.123));
      continue;
    }
    put(g, piece(new SphereGeometry(0.0145, 12, 10), '#b9b2a2'), at(x, 0.01, 0.1));
    put(g, piece(new SphereGeometry(0.0085, 10, 8), '#1d1a18'), at(x * 1.02, 0.009, 0.1075));
    put(g, piece(new SphereGeometry(0.0172, 12, 10), b.skin), at(x, 0.0175, 0.098)); // the lid
    if (b.hair && bare)
      limb(g, at(x * 0.55, 0.037, 0.121), at(x * 1.55, 0.04, 0.105), 0.006, b.hair);
    if (bare && !/Elf|Gnome|Orc|Goblin/.test(species))
      put(
        g,
        piece(new SphereGeometry(0.03, 10, 8), b.skin),
        at(x * 2.62, -0.005, -0.012),
      ).scale.set(0.4, 1, 0.7);
  }
  if (bare) limb(g, at(-0.024, -0.079, 0.106), at(0.024, -0.079, 0.106), 0.004, '#7a4238');
  if (dead) {
    put(g, piece(new ConeGeometry(0.014, 0.03, 3), '#14110f'), at(0, -0.032, 0.122));
    for (let k = -3; k <= 3; k++)
      limb(g, at(k * 0.011, -0.069, 0.109), at(k * 0.011, -0.088, 0.105), 0.0048, BONE);
  }
  if (b.hair) {
    const hair = lump(64, (v) => {
      const { x, y, z } = v;
      // Down to the brow in front, over the ears, and to the nape behind.
      const part = z > 0 ? 0.13 * x + 0.05 * Math.sin(x * 11) : 0;
      const line = (z > 0 ? -0.12 + 0.74 * Math.min(1, z * 1.5) : -0.12 + 0.62 * z) + part;
      const lock = 0.022 * Math.sin(Math.atan2(x, z + 0.4) * 26 + 3 * y);
      const thick = y > line ? 1.09 + lock + 0.05 * Math.max(0, y) : 0.9;
      face(v, false);
      v.multiplyScalar(R * thick);
    });
    g.add(piece(hair, b.hair));
  }
  const ears =
    species === 'Elf'
      ? 0.13
      : species === 'Goblin'
        ? 0.2
        : species === 'Gnome' || species === 'Orc'
          ? 0.11
          : 0;
  for (const side of [-1, 1]) {
    if (ears)
      put(
        g,
        piece(new ConeGeometry(0.028, ears, 10), b.skin),
        at(side * 0.135, 0.02, -0.01),
        at(-0.35, 0, -side * 1.05),
      );
    if (species === 'Tiefling') {
      const horn = piece(new TorusGeometry(0.1, 0.017, 8, 16, Math.PI * 0.75), '#3b2a2a');
      put(g, horn, at(side * 0.075, 0.085, -0.07), at(0, -Math.PI / 2 + side * 0.35, 0));
    }
    if (species === 'Orc')
      put(g, piece(new ConeGeometry(0.014, 0.06, 6), BONE), at(side * 0.04, -0.06, 0.125));
  }
  if (species === 'Dwarf') {
    put(
      g,
      piece(
        lump(48, (v) => {
          const lock = 1 + 0.06 * Math.sin(Math.atan2(v.x, v.z) * 13 + 5 * v.y);
          const taper = 1 - 0.55 * Math.max(0, -v.y);
          v.set(v.x * 0.098 * lock * taper, v.y * 0.17, v.z * 0.06 * lock * taper);
        }),
        b.hair!,
      ),
      at(0, -0.19, 0.075),
      at(-0.1, 0, 0),
    );
  }
  return g;
}

/** Build the dressed miniature, and note where each slot sits on it. */
export function buildFigure(spec: FigureSpec): { root: Group; anchors: Record<GearSlot, Vector3> } {
  const root = new Group();
  const own = SPECIES[spec.species] ?? HUMAN;
  const tone = hasTones(spec.species) ? TONES[spec.complexion ?? ''] : undefined;
  const b: Build = { ...own, ...tone, hair: tone?.hair ?? own.hair };
  if (spec.skin) b.skin = spec.skin;
  // White hair stays white, whoever has it.
  if (spec.species === 'Gnome') b.hair = own.hair;
  const cloth = spec.cloth ?? CLASS_CLOTH[spec.cls] ?? '#8a8172';
  const isMagic = (slot: GearSlot) => spec.magic.includes(slot);
  const body = put(root, new Group(), at(0, 0.09, 0));
  body.scale.set(b.width, b.height, b.width);
  /** A point on the scaled body, for things that keep their own size. */
  const on = (x: number, y: number, z: number) => at(x * b.width, 0.09 + y * b.height, z * b.width);

  // The base it stands on.
  put(root, piece(new CylinderGeometry(0.5, 0.54, 0.09, 40), spec.base ?? OURS), at(0, 0.045, 0));
  put(root, piece(new CylinderGeometry(0.46, 0.46, 0.005, 40), GROUND), at(0, 0.092, 0));

  const armor = spec.armor;
  const heavy = !!armor && HEAVY.has(armor);
  const light = !!armor && LIGHT.has(armor);
  const armorMagic = isMagic('armor');
  const mail = armor?.includes('mail') || armor === 'chain shirt';
  const shell = light ? LEATHER : mail ? DARK_STEEL : STEEL;
  const robed = ROBED.has(spec.cls) && !heavy;

  // Goblins and the undead are not sculpted yet.
  const fine = spec.species in FACES && sculptsHave('man');
  const flush = tone?.coiled ? 0.4 : 0.55; // deep skin shows less of the blood under it
  const skin =
    spec.species === 'Dragonborn'
      ? { main: b.skin, belly: tint(b.skin, '#e8c987', 0.55), dark: shade(b.skin, 0.18) }
      : {
          main: b.skin,
          belly: tint(b.skin, tone?.coiled ? '#8f453a' : '#a5382e', flush),
          dark: spec.species === 'Goliath' ? '#38424a' : tint('#35160f', shade(b.skin, 0.1), 0.6),
        };
  /** One colour for a piece, with a paler trim and a darker strap or groove. */
  const dyed = (c: string): Inks => ({
    main: c,
    belly: tint(c, '#e8c987', 0.5),
    dark: shade(c, 0.12),
  });
  const forged = { metal: true, roughness: 0.38, magic: armorMagic };
  const rings = { ...forged, defines: { MAIL: '' } };
  const plated =
    !armor || mail || light ? null : heavy ? 'full' : armor.startsWith('half') ? 'arms' : 'chest';

  /** A hinge with room for both kinds of part: those scaled with the body and those that are not. */
  const joint = (name: string, x: number, y: number, z: number) => {
    const { child } = hinge(root, name, on(x, y, z));
    const scaled = put(child, new Group(), body.position);
    scaled.scale.copy(body.scale);
    return { root: child, body: scaled };
  };
  root.userData.stride = robed ? 0.22 : 0.6; // a robe hides the legs, so they must stay inside it

  // Legs and feet.
  for (const side of [-1, 1]) {
    const { body: leg } = joint(side < 0 ? 'legA' : 'legB', side * 0.1, 0.84, 0);
    const knee = at(side * 0.13, 0.46, 0.03);
    const ankle = at(side * 0.15, 0.1, 0);
    if (!fine) {
      limb(leg, at(side * 0.1, 0.84, 0), knee, 0.09, DARK_LEATHER, false, 0.062);
      limb(leg, knee, ankle, 0.06, heavy ? shell : DARK_LEATHER, heavy && armorMagic, 0.044, 0.16);
      if (heavy) put(leg, piece(new SphereGeometry(0.07, 14, 10), shell, armorMagic), knee);
    }
    const winged = spec.boots === 'Winged Boots';
    const shoe = spec.boots ? (winged ? BRASS : LEATHER) : '#3b2f27';
    if (fine) {
      if (!robed) grow(leg, 'trouser', dyed('#4a3a2c'), null, { mirror: side < 0, roughness: 0.9 });
      if (plated === 'full')
        grow(leg, 'greave', dyed(STEEL), null, { ...forged, mirror: side < 0 });
      else grow(leg, 'boot', dyed(shoe), null, { mirror: side < 0, roughness: 0.62 });
    } else {
      limb(
        leg,
        at(side * 0.15, 0.055, -0.03),
        at(side * 0.17, 0.045, 0.12),
        0.056,
        shoe,
        false,
        0.046,
      );
      if (spec.boots)
        put(
          leg,
          turned(
            [
              [0.075, 0.05],
              [0.082, 0.3],
              [0.1, 0.36],
            ],
            shoe,
          ),
          at(side * 0.147, 0, 0),
        );
    }
    if (spec.boots) {
      if (winged) {
        const wing = plate(
          [
            [0, 0],
            [0.16, 0.12],
            [0.13, 0.02],
            [0.1, -0.04],
          ],
          0.012,
          BONE,
        );
        put(leg, wing, at(side * 0.23, 0.24, -0.03), at(0, side < 0 ? Math.PI - 0.5 : 0.5, 0));
      }
    }
  }

  if (!armor && armorMagic) {
    // An enchantment with nothing under it shows as a trim of light at the collar.
    put(
      body,
      piece(new TorusGeometry(0.13, 0.018, 8, 24), GLOW, true),
      at(0, 1.42, 0),
      at(Math.PI / 2, 0, 0),
    );
  }

  // Cloth, then armor over it.
  if (fine) {
    if (mail) {
      grow(body, 'hauberk', dyed(DARK_STEEL), null, rings);
      if (!robed) grow(body, 'tabard', dyed(cloth), null, { roughness: 0.9 });
    } else if (!robed) grow(body, 'tunic', dyed(cloth), null, { roughness: 0.9 });
    if (robed) {
      grow(body, 'robe', dyed(cloth), null, { roughness: 0.9 });
      for (const [name, color, trim] of VESTMENTS[spec.cls]) {
        if (name === 'sunburst' && plated) continue; // under the breastplate
        if (name === 'brooch' && spec.cloak) continue; // the cloak has its own clasp
        // The collar stands too high for the sculpt file, so it is kept lower and lifted here.
        const to = name === 'collar' ? put(body, new Group(), at(0, 1.4, 0)) : body;
        grow(
          to,
          name,
          { main: color, belly: trim ?? color, dark: shade(color, 0.2) },
          null,
          color === BRASS ? { metal: true, roughness: 0.38 } : { roughness: 0.9 },
        );
      }
    }
    if (light) grow(body, 'jerkin', dyed(LEATHER), null, { roughness: 0.6, magic: armorMagic });
    if (plated) grow(body, 'cuirass', dyed(STEEL), null, forged);
    grow(body, 'belt', dyed(DARK_LEATHER), null, { roughness: 0.6 });
    grow(body, 'buckle', dyed(BRASS), null, { metal: true, roughness: 0.38 });
  } else {
    const hem: [number, number][] = robed
      ? [
          [0.3, 0.13],
          [0.24, 0.5],
        ]
      : [[0.23, 0.62]];
    const trunk: [number, number][] = [
      [0.2, 0.88],
      [0.168, 1.0],
      [0.212, 1.22],
      [0.218, 1.34],
      [0.14, 1.42],
      [0.06, 1.47],
    ];
    put(body, turned([...hem, ...trunk], cloth, false, robed ? 0.075 : 0.05), at(0, 0, 0)).scale.z =
      robed ? 0.85 : 0.72;
    if (armor) {
      const skirt: [number, number][] = light
        ? [[0.215, 0.84]]
        : [
            [0.25, 0.66],
            [0.22, 0.86],
          ];
      const fit = turned(
        [...skirt, [0.185, 1.0], [0.232, 1.22], [0.234, 1.35], [0.15, 1.43], [0.09, 1.46]],
        shell,
        armorMagic,
      );
      if (mail) fit.material = paint(shell, armorMagic, true);
      put(body, fit, at(0, 0, 0)).scale.z = robed ? 0.88 : 0.78;
      if (heavy || armor === 'half plate armor') {
        for (const side of [-1, 1]) {
          const cap = new SphereGeometry(0.12, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2);
          put(
            body,
            piece(cap, shell, armorMagic),
            at(side * 0.265, 1.34, 0),
            at(0, 0, -side * 0.5),
          );
        }
      }
      if (armor === 'studded leather armor') {
        for (const [x, y] of [
          [-0.09, 1.28],
          [0.09, 1.28],
          [-0.07, 1.14],
          [0.07, 1.14],
        ]) {
          put(body, new Mesh(new SphereGeometry(0.017, 8, 6), paint(BRASS)), at(x, y, 0.172));
        }
      }
    }
    put(
      body,
      piece(new CylinderGeometry(0.192, 0.196, 0.05, 36, 1, true), DARK_LEATHER),
      at(0, 0.985, 0),
    ).scale.z = 0.8;
    put(body, plate(BUCKLE, 0.02, BRASS), at(0, 0.985, 0.158));
    put(
      body,
      piece(new CapsuleGeometry(0.032, 0.025, 4, 12), DARK_LEATHER),
      at(0.135, 0.945, 0.11),
      at(0, 0.7, 0),
    ).scale.x = 1.25;
  }

  // Arms. The right hand is at -x: the viewer's left when the figure faces out.
  const sleeve = heavy ? shell : cloth;
  const trim = heavy ? DARK_LEATHER : shade(cloth, 0.45);
  if (!fine)
    put(
      body,
      piece(new TorusGeometry(0.072, 0.014, 10, 28), trim),
      at(0, 1.452, 0.004),
      at(Math.PI / 2 + 0.12, 0, 0),
    );
  const elbowR = at(-0.37, 1.1, 0.0);
  const handR = at(-0.4, 1.0, 0.25);
  const elbowL = at(0.37, 1.1, -0.02);
  const handL = fine ? at(0.4, 1.0, 0.25) : at(0.36, 0.92, 0.2);
  const hand = spec.gloves
    ? spec.gloves === 'Gauntlets of Ogre Power'
      ? STEEL
      : DARK_LEATHER
    : b.skin;
  const armR = joint('armR', -0.25, 1.34, 0);
  const armL = joint('armL', 0.25, 1.34, 0);
  for (const [side, elbow, wrist] of [
    [-1, elbowR, handR],
    [1, elbowL, handL],
  ] as const) {
    const arm = (side < 0 ? armR : armL).body;
    if (fine) {
      const mirror = side < 0;
      if (robed) grow(arm, 'bell-sleeve', dyed(cloth), null, { roughness: 0.9, mirror });
      else if (mail) grow(arm, 'sleeve', dyed(DARK_STEEL), null, { ...rings, mirror });
      else grow(arm, 'sleeve', dyed(cloth), null, { roughness: 0.9, mirror });
      const bracers = spec.gloves?.startsWith('Bracers');
      const flesh = { ...skin, main: spec.gloves && !bracers ? hand : b.skin };
      grow(arm, 'hand', flesh, null, { mirror, metal: hand === STEEL, roughness: 0.6 });
      if (plated && plated !== 'chest')
        grow(arm, 'armplate', dyed(STEEL), null, { ...forged, mirror });
      else if (bracers)
        grow(arm, 'bracer', dyed(BRASS), null, { metal: true, roughness: 0.38, mirror });
      else if (!robed) grow(arm, 'bracer', dyed(DARK_LEATHER), null, { roughness: 0.6, mirror });
      continue;
    }
    limb(arm, at(side * 0.232, 1.335, 0), elbow, 0.066, sleeve, heavy && armorMagic, 0.05, 0.05);
    // The end of the sleeve, turned back.
    const end = elbow.clone().lerp(wrist, robed ? 0.55 : 0.12);
    limb(arm, elbow, end, 0.054, sleeve, heavy && armorMagic, robed ? 0.066 : 0.054);
    limb(arm, end, elbow.clone().lerp(wrist, robed ? 0.62 : 0.2), robed ? 0.07 : 0.057, trim);
    limb(arm, elbow, wrist, 0.05, spec.gloves ? hand : b.skin, false, 0.034, 0.1);
    // A fist: the back of the hand, four fingers round whatever it holds, and a thumb.
    put(arm, piece(new SphereGeometry(0.045, 14, 12), hand), wrist).scale.set(1, 0.95, 1.1);
    for (let k = 0; k < 4; k++) {
      const y = 0.03 - k * 0.02;
      limb(
        arm,
        wrist.clone().add(at(side * 0.034, y, 0.03)),
        wrist.clone().add(at(-side * 0.018, y, 0.048)),
        0.0125,
        hand,
      );
    }
    limb(
      arm,
      wrist.clone().add(at(-side * 0.036, 0.016, 0.01)),
      wrist.clone().add(at(-side * 0.022, 0.034, 0.045)),
      0.014,
      hand,
    );
    if (spec.gloves) {
      const cuff = elbow.clone().lerp(wrist, 0.45);
      limb(
        arm,
        elbow.clone().lerp(wrist, 0.3),
        cuff,
        0.07,
        spec.gloves.startsWith('Bracers') ? BRASS : hand,
      );
    }
  }
  for (let i = 0; i < spec.rings; i++) {
    put(
      armR.body,
      piece(new TorusGeometry(0.03, 0.013, 8, 16), BRASS),
      handR.clone().add(at(0.02 - i * 0.045, 0.02, 0.06)),
    );
  }

  // Head.
  if (!fine) put(root, piece(new CapsuleGeometry(0.052, 0.08, 4, 14), b.skin), on(0, 1.49, 0));
  const head = put(
    root,
    fine ? sculptHead(spec.species, b, skin, !!tone?.coiled) : buildHead(spec.species, b),
    on(0, 1.5, 0).add(at(0, 0.125, 0.015)),
  );
  head.scale.setScalar(b.head * 0.88);

  // In the hands.
  const weapon = spec.weapon && MELEE[spec.weapon]?.(isMagic('weapon'));
  const grip = on(handR.x, handR.y, handR.z);
  if (weapon) put(armR.root, weapon, grip, at(0.06, 0, 0.05));
  if (spec.shield) {
    const face: [number, number][] = [
      [-0.2, 0.24],
      [0, 0.28],
      [0.2, 0.24],
      [0.19, -0.02],
      [0.11, -0.2],
      [0, -0.3],
      [-0.11, -0.2],
      [-0.19, -0.02],
    ];
    const shield = put(
      armL.root,
      new Group(),
      fine ? on(0.43, 1.0, 0.345) : on(0.44, 1.0, 0.22),
      at(0, fine ? 0.3 : 0.55, 0),
    );
    if (sculptsHave('shield-rim')) {
      grow(shield, 'shield-rim', dyed(STEEL), null, { metal: true, magic: isMagic('shield') });
      grow(shield, 'shield-face', dyed(cloth), null, { roughness: 0.6 });
    } else {
      shield.add(plate(face, 0.035, STEEL, isMagic('shield')));
      put(
        shield,
        plate(
          face.map(([x, y]) => [x * 0.8, y * 0.8]),
          0.02,
          cloth,
        ),
        at(0, 0, 0.022),
      );
      put(shield, piece(new SphereGeometry(0.055, 14, 10), BRASS), at(0, 0.02, 0.035));
    }
  }

  // On the back.
  if (spec.cloak) {
    const color = spec.cloak.includes('Displacement')
      ? '#3a3350'
      : spec.cloak.includes('Diplomat')
        ? '#8d2f3c'
        : spec.cloak.includes('Mantle')
          ? '#4f7d78'
          : '#39536b';
    const back = new CylinderGeometry(0.2, 0.4, 1.2, 56, 10, true, Math.PI * 0.55, Math.PI * 0.9);
    put(body, piece(hang(back, 0.09), color), at(0, 0.83, -0.015)).scale.z = 0.82;
    put(
      body,
      piece(new TorusGeometry(0.155, 0.035, 8, 24), color),
      at(0, 1.43, -0.01),
      at(Math.PI / 2, 0, 0),
    );
    put(body, piece(new SphereGeometry(0.03, 10, 8), BRASS), at(0, 1.41, 0.16));
  }
  if (spec.ranged) {
    const { model, onBack } = rangedWeapon(spec.ranged, isMagic('ranged'));
    if (onBack) {
      const sling = put(root, new Group(), on(0, 1.12, -0.3), at(0, 0, 0.55));
      sling.add(model);
      if (spec.ranged.endsWith('bow') && !spec.ranged.includes('hand')) {
        const quiver = put(root, new Group(), on(0.1, 1.12, -0.25), at(0, 0, -0.35));
        const full = armed('quiver', false, BONE);
        if (full) quiver.add(full);
        else {
          quiver.add(piece(new CylinderGeometry(0.06, 0.05, 0.42, 12), LEATHER));
          for (const x of [-0.025, 0.02]) limb(quiver, at(x, 0.2, 0), at(x, 0.32, 0), 0.01, BONE);
        }
      }
    } else put(root, model, on(0.2, 0.9, 0.08));
  }

  // Trinkets.
  let hip = 1;
  for (const name of spec.accessories) {
    if (name.startsWith('Belt')) {
      put(
        body,
        piece(new TorusGeometry(0.19, 0.038, 8, 28), LEATHER),
        at(0, 0.99, 0),
        at(Math.PI / 2, 0, 0),
      ).scale.y = 0.88;
      put(body, piece(new SphereGeometry(0.055, 12, 10), BRASS), at(0, 0.99, 0.18)).scale.z = 0.5;
    } else if (name.startsWith('Headband')) {
      put(
        head,
        piece(new TorusGeometry(0.135, 0.018, 8, 28), BRASS),
        at(0, 0.06, 0),
        at(Math.PI / 2 - 0.12, 0, 0),
      );
    } else if (name.startsWith('Eyes')) {
      for (const x of [-0.052, 0.052])
        put(head, piece(new TorusGeometry(0.037, 0.011, 8, 16), BRASS), at(x, 0.015, 0.135));
    } else if (name.startsWith('Banner')) {
      const pole = put(root, new Group(), on(0.12, 1.0, -0.28));
      limb(pole, at(0, -0.4, 0), at(0, 1.05, 0), 0.016, WOOD);
      put(
        pole,
        plate(
          [
            [0, 0],
            [0.42, 0],
            [0.34, -0.17],
            [0.42, -0.34],
            [0, -0.34],
          ],
          0.012,
          '#ab4431',
        ),
        at(0.01, 1.03, 0),
      );
    } else if (/Amulet|Periapt|Scarab|Brooch/.test(name)) {
      put(
        body,
        piece(new TorusGeometry(0.1, 0.01, 6, 24), BRASS),
        at(0, 1.36, 0.095),
        at(-0.35, 0, 0),
      ).scale.y = 1.15;
      put(body, piece(new IcosahedronGeometry(0.042), GLOW, true), at(0, 1.235, 0.2));
    } else {
      // Lantern, censer, luck stone: hung at the belt, one each side.
      hip = -hip;
      const hung = put(root, new Group(), on(-hip * 0.2, 0.84, 0.16));
      const lit = /Lantern|Censer/.test(name);
      hung.add(
        piece(
          lit ? new CylinderGeometry(0.05, 0.06, 0.12, 8) : new SphereGeometry(0.05, 10, 8),
          lit ? '#ffd76a' : '#6fb08a',
          lit,
        ),
      );
      if (lit) put(hung, piece(new ConeGeometry(0.065, 0.06, 8), DARK_STEEL), at(0, 0.09, 0));
    }
  }

  return {
    root,
    anchors: {
      weapon: grip,
      ring: on(-0.43, 0.96, 0.29),
      gloves: on(-0.385, 1.06, 0.1),
      armor: on(-0.12, 1.26, 0.15),
      cloak: on(0.17, 1.42, -0.05),
      ranged: on(0.2, 1.28, -0.22),
      accessory: on(0.03, 1.2, 0.18),
      shield: on(0.42, 0.98, 0.22),
      boots: on(0.16, 0.2, 0.06),
    },
  };
}

export function discard(root: Object3D): void {
  root.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    o.geometry.dispose();
    for (const m of [o.material as Material | Material[]].flat()) m.dispose();
  });
}

const FRONT = -0.22; // a slight three-quarter turn, so depth reads at once

/**
 * Start drawing into `canvas`. `onDraw` runs after every frame with a slot-to-pixel lookup, so
 * the caller can keep its slot lines attached to the body. Throws when WebGL is unavailable.
 */
export function mountFigure(
  canvas: HTMLCanvasElement,
  onDraw: (project: Project, frontShowing: boolean) => void,
): FigureHandle {
  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true });
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const scene = new Scene();
  const camera = new PerspectiveCamera(27, 1, 0.1, 20);
  const light = lightUp(renderer, scene, 1.6);
  light.lamp.position.set(-2, 3.6, 3.2);
  light.lamp.target.position.set(0, 1, 0);

  const stand = new Group();
  scene.add(stand);
  let figure: ReturnType<typeof buildFigure> | null = null;
  let target = FRONT;
  let frame = 0;
  stand.rotation.y = FRONT;

  const draw = () => {
    renderer.render(scene, camera);
    const { clientWidth: w, clientHeight: h } = canvas;
    onDraw(
      (slot) => {
        const p = stand.localToWorld(figure!.anchors[slot].clone()).project(camera);
        return { x: ((p.x + 1) / 2) * w, y: ((1 - p.y) / 2) * h };
      },
      Math.cos(stand.rotation.y) > 0.3,
    );
  };
  const step = () => {
    frame = 0;
    const left = target - stand.rotation.y;
    stand.rotation.y = still || Math.abs(left) < 0.01 ? target : stand.rotation.y + left * 0.16;
    if (stand.rotation.y !== target) frame = requestAnimationFrame(step);
    if (figure) draw();
  };
  const redraw = () => {
    if (!frame) frame = requestAnimationFrame(step);
  };

  const handle: FigureHandle = {
    dress(spec) {
      if (figure) {
        stand.remove(figure.root);
        discard(figure.root);
      }
      figure = buildFigure(spec);
      stand.add(figure.root);
      redraw();
    },
    face(side) {
      const want = side === 'front' ? FRONT : FRONT + Math.PI;
      // The nearest equivalent angle, so a hand-turned figure takes the short way round.
      target = want + Math.round((stand.rotation.y - want) / (2 * Math.PI)) * 2 * Math.PI;
      redraw();
    },
    turnBy(angle) {
      target = stand.rotation.y += angle;
      redraw();
    },
    resize() {
      const { clientWidth: w, clientHeight: h } = canvas;
      if (!w || !h) return;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      // Far enough back that a polearm's tip and the base both fit, however narrow the stage.
      camera.position.set(0, 1.5, Math.max(4.9, 2.8 / camera.aspect));
      camera.lookAt(0, 1.04, 0);
      camera.updateProjectionMatrix();
      redraw();
    },
    dispose() {
      cancelAnimationFrame(frame);
      if (figure) discard(figure.root);
      light.dispose();
      renderer.dispose();
    },
  };
  handle.resize();
  return handle;
}
