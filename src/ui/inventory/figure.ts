/**
 * The adventurer as a painted miniature: a small procedural three.js model on a round base, in
 * flat inks with a drawn outline, wearing exactly what the character has equipped. Loaded on
 * demand by InventoryPanel, so three.js stays out of the first page load. Draws only when
 * something changes; there is no idle loop.
 *
 * @module ui/inventory/figure
 */

import {
  BackSide,
  BufferGeometry,
  CapsuleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DataTexture,
  DirectionalLight,
  DoubleSide,
  ExtrudeGeometry,
  Group,
  HemisphereLight,
  IcosahedronGeometry,
  LatheGeometry,
  Mesh,
  type Material,
  MeshToonMaterial,
  NearestFilter,
  Object3D,
  PerspectiveCamera,
  RedFormat,
  Scene,
  ShaderMaterial,
  Shape,
  SphereGeometry,
  TorusGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import type { GearSlot } from '../../game/loot/equipment';

/** What the miniature shows. Item names are the game's own; unknown ones are simply not drawn. */
export interface FigureSpec {
  species: string;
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
  Tiefling: { height: 1.01, width: 0.95, head: 0.97, skin: '#b0505a', hair: '#2b2230' },
};

const STEEL = '#bfc6bd';
const DARK_STEEL = '#8d958f';
const LEATHER = '#8b5a34';
const DARK_LEATHER = '#5b3c26';
const WOOD = '#8a6238';
const BRASS = '#e0b23e';
const BONE = '#efe9d6';
const GLOW = '#8fd8ff';

const ROBED = new Set(['Cleric', 'Druid', 'Sorcerer', 'Warlock', 'Wizard']);
const HEAVY = new Set(['plate armor', 'splint armor', 'chain mail', 'ring mail']);
const LIGHT = new Set(['leather armor', 'studded leather armor', 'padded armor', 'hide armor']);

/* Three flat tones instead of smooth shading. */
const TONES = new DataTexture(new Uint8Array([105, 185, 255]), 3, 1, RedFormat);
TONES.minFilter = TONES.magFilter = NearestFilter;
TONES.needsUpdate = true;

/** The drawn outline. `width` is in model units: the board sees figures small, so it asks for more. */
export const INK = new ShaderMaterial({
  side: BackSide,
  uniforms: { width: { value: 0.011 } },
  vertexShader:
    'uniform float width;void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position+normal*width,1.0);}',
  fragmentShader: 'void main(){gl_FragColor=vec4(0.07,0.08,0.08,1.0);}',
});

export const at = (x: number, y: number, z: number) => new Vector3(x, y, z);

export const paint = (color: string, magic = false) =>
  new MeshToonMaterial({
    color,
    gradientMap: TONES,
    side: DoubleSide,
    ...(magic ? { emissive: new Color(GLOW), emissiveIntensity: 0.42 } : {}),
  });

/** One inked piece. */
export function piece(geometry: BufferGeometry, color: string, magic = false): Mesh {
  const mesh = new Mesh(geometry, paint(color, magic));
  mesh.add(new Mesh(geometry, INK));
  return mesh;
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

/** A rounded rod from `a` to `b`. */
export function limb(parent: Object3D, a: Vector3, b: Vector3, r: number, color: string, magic = false) {
  const along = b.clone().sub(a);
  const mesh = piece(new CapsuleGeometry(r, along.length(), 4, 12), color, magic);
  mesh.quaternion.setFromUnitVectors(at(0, 1, 0), along.normalize());
  mesh.position.copy(a).add(b).multiplyScalar(0.5);
  parent.add(mesh);
}

/** A flat cut-out with a little thickness, centred on z = 0. */
export function plate(points: [number, number][], depth: number, color: string, magic = false): Mesh {
  const shape = new Shape(points.map(([x, y]) => new Vector2(x, y)));
  const g = new ExtrudeGeometry(shape, { depth, bevelEnabled: false });
  return piece(g.translate(0, 0, -depth / 2), color, magic);
}

export const turned = (profile: [number, number][], color: string, magic = false) =>
  piece(
    new LatheGeometry(
      profile.map(([r, y]) => new Vector2(r, y)),
      24,
    ),
    color,
    magic,
  );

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

export const MELEE: Record<string, (magic: boolean) => Group> = {
  dagger: (m) => sword(0.3, 0.05, m),
  shortsword: (m) => sword(0.5, 0.065, m),
  scimitar: (m) => sword(0.62, 0.07, m, 0.07),
  rapier: (m) => sword(0.78, 0.034, m),
  longsword: (m) => sword(0.76, 0.075, m),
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

function rangedWeapon(name: string, magic: boolean): { model: Group; onBack: boolean } {
  const model = new Group();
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

function buildHead(species: string, b: Build): Group {
  const g = new Group();
  const skull = put(g, piece(new SphereGeometry(0.135, 20, 16), b.skin), at(0, 0, 0));
  skull.scale.set(0.92, 1.12, 1);
  for (const x of [-0.05, 0.05]) {
    put(g, new Mesh(new SphereGeometry(0.016, 8, 6), paint('#16181a')), at(x, 0.015, 0.128));
  }
  if (species !== 'Dragonborn')
    put(
      g,
      new Mesh(new ConeGeometry(0.022, 0.06, 8), paint(b.skin)),
      at(0, -0.02, 0.138),
      at(0.5, 0, 0),
    );
  if (b.hair) {
    const cap = new SphereGeometry(0.148, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.52);
    put(g, piece(cap, b.hair), at(0, 0.03, -0.022), at(-0.42, 0, 0)).scale.set(0.95, 1.08, 1);
  }
  const ears = species === 'Elf' ? 0.17 : species === 'Gnome' || species === 'Orc' ? 0.11 : 0;
  for (const side of [-1, 1]) {
    if (ears)
      put(
        g,
        piece(new ConeGeometry(0.03, ears, 6), b.skin),
        at(side * 0.15, 0.03, -0.01),
        at(-0.35, 0, -side * 1.05),
      );
    if (species === 'Tiefling') {
      const horn = piece(new TorusGeometry(0.1, 0.02, 6, 12, Math.PI * 0.75), '#3b2a2a');
      put(g, horn, at(side * 0.09, 0.12, -0.07), at(0, -Math.PI / 2 + side * 0.35, 0));
    }
    if (species === 'Orc')
      put(g, piece(new ConeGeometry(0.014, 0.06, 6), BONE), at(side * 0.04, -0.06, 0.125));
    if (species === 'Dragonborn')
      put(
        g,
        piece(new ConeGeometry(0.03, 0.17, 6), '#7e3f27'),
        at(side * 0.08, 0.1, -0.1),
        at(-1.9, 0, 0),
      );
  }
  if (species === 'Dragonborn') {
    const snout = piece(new CapsuleGeometry(0.06, 0.09, 4, 10), b.skin);
    put(g, snout, at(0, -0.035, 0.14), at(Math.PI / 2, 0, 0)).scale.set(1.1, 1, 0.8);
  }
  if (species === 'Dwarf') {
    put(
      g,
      piece(new ConeGeometry(0.115, 0.32, 12), b.hair!),
      at(0, -0.2, 0.075),
      at(Math.PI + 0.12, 0, 0),
    ).scale.z = 0.6;
  }
  return g;
}

/** Build the dressed miniature, and note where each slot sits on it. */
export function buildFigure(spec: FigureSpec): { root: Group; anchors: Record<GearSlot, Vector3> } {
  const root = new Group();
  const own = SPECIES[spec.species] ?? HUMAN;
  const b = spec.skin ? { ...own, skin: spec.skin } : own;
  const cloth = spec.cloth ?? CLASS_CLOTH[spec.cls] ?? '#8a8172';
  const isMagic = (slot: GearSlot) => spec.magic.includes(slot);
  const body = put(root, new Group(), at(0, 0.09, 0));
  body.scale.set(b.width, b.height, b.width);
  /** A point on the scaled body, for things that keep their own size. */
  const on = (x: number, y: number, z: number) => at(x * b.width, 0.09 + y * b.height, z * b.width);

  // The base it stands on.
  put(root, piece(new CylinderGeometry(0.5, 0.54, 0.09, 40), spec.base ?? BONE), at(0, 0.045, 0));
  put(
    root,
    new Mesh(new CylinderGeometry(0.44, 0.44, 0.005, 40), paint('#59645a')),
    at(0, 0.092, 0),
  );

  const armor = spec.armor;
  const heavy = !!armor && HEAVY.has(armor);
  const light = !!armor && LIGHT.has(armor);
  const armorMagic = isMagic('armor');
  const mail = armor?.includes('mail') || armor === 'chain shirt';
  const shell = light ? LEATHER : mail ? DARK_STEEL : STEEL;
  const robed = ROBED.has(spec.cls) && !heavy;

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
    limb(leg, at(side * 0.1, 0.84, 0), knee, 0.085, DARK_LEATHER);
    limb(leg, knee, ankle, 0.065, heavy ? shell : DARK_LEATHER, heavy && armorMagic);
    const winged = spec.boots === 'Winged Boots';
    const shoe = spec.boots ? (winged ? BRASS : LEATHER) : '#3b2f27';
    limb(leg, at(side * 0.15, 0.055, -0.03), at(side * 0.17, 0.05, 0.12), 0.058, shoe);
    if (spec.boots) {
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

  // Cloth, then armor over it.
  const hem: [number, number][] = robed
    ? [
        [0.3, 0.13],
        [0.24, 0.5],
      ]
    : [[0.23, 0.62]];
  const trunk: [number, number][] = [
    [0.2, 0.88],
    [0.165, 1.0],
    [0.21, 1.24],
    [0.19, 1.38],
    [0.06, 1.47],
  ];
  put(body, turned([...hem, ...trunk], cloth), at(0, 0, 0)).scale.z = robed ? 0.85 : 0.74;
  if (armor) {
    const skirt: [number, number][] = light
      ? [[0.215, 0.84]]
      : [
          [0.25, 0.66],
          [0.22, 0.86],
        ];
    const fit = turned(
      [...skirt, [0.185, 1.0], [0.232, 1.24], [0.212, 1.39], [0.1, 1.46]],
      shell,
      armorMagic,
    );
    put(body, fit, at(0, 0, 0)).scale.z = robed ? 0.88 : 0.78;
    if (heavy || armor === 'half plate armor') {
      for (const side of [-1, 1]) {
        const cap = new SphereGeometry(0.12, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2);
        put(body, piece(cap, shell, armorMagic), at(side * 0.265, 1.34, 0), at(0, 0, -side * 0.5));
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
  } else if (armorMagic) {
    // An enchantment with nothing under it shows as a trim of light at the collar.
    put(
      body,
      piece(new TorusGeometry(0.13, 0.018, 8, 24), GLOW, true),
      at(0, 1.42, 0),
      at(Math.PI / 2, 0, 0),
    );
  }
  put(
    body,
    piece(new TorusGeometry(0.178, 0.022, 8, 28), DARK_LEATHER),
    at(0, 0.99, 0),
    at(Math.PI / 2, 0, 0),
  ).scale.y = 0.84;

  // Arms. The right hand is at -x: the viewer's left when the figure faces out.
  const sleeve = heavy ? shell : cloth;
  const elbowR = at(-0.37, 1.1, 0.0);
  const handR = at(-0.4, 1.0, 0.25);
  const elbowL = at(0.37, 1.1, -0.02);
  const handL = at(0.36, 0.92, 0.2);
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
    limb(arm, at(side * 0.25, 1.34, 0), elbow, 0.066, sleeve, heavy && armorMagic);
    limb(arm, elbow, wrist, 0.05, spec.gloves ? hand : b.skin);
    put(arm, piece(new SphereGeometry(0.062, 12, 10), hand), wrist);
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
  put(root, piece(new CapsuleGeometry(0.055, 0.08, 4, 10), b.skin), on(0, 1.49, 0));
  const head = put(root, buildHead(spec.species, b), on(0, 1.5, 0).add(at(0, 0.14, 0.015)));
  head.scale.setScalar(b.head);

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
    const shield = put(armL.root, new Group(), on(0.44, 1.0, 0.22), at(0, 0.55, 0));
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

  // On the back.
  if (spec.cloak) {
    const color = spec.cloak.includes('Displacement')
      ? '#3a3350'
      : spec.cloak.includes('Diplomat')
        ? '#8d2f3c'
        : spec.cloak.includes('Mantle')
          ? '#4f7d78'
          : '#39536b';
    const back = new CylinderGeometry(0.2, 0.4, 1.2, 24, 1, true, Math.PI * 0.55, Math.PI * 0.9);
    put(body, piece(back, color), at(0, 0.83, -0.015)).scale.z = 0.82;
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
      if (!spec.ranged.includes('hand')) {
        const quiver = put(root, new Group(), on(0.1, 1.12, -0.25), at(0, 0, -0.35));
        quiver.add(piece(new CylinderGeometry(0.06, 0.05, 0.42, 12), LEATHER));
        for (const x of [-0.025, 0.02]) limb(quiver, at(x, 0.2, 0), at(x, 0.32, 0), 0.01, BONE);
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
    for (const m of [o.material as Material | Material[]].flat()) if (m !== INK) m.dispose();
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
  const key = new DirectionalLight('#fff4dc', 2.5);
  key.position.set(-2, 3.2, 3.5);
  scene.add(key, new HemisphereLight('#dfe9ff', '#5a4a3a', 1.5));

  const stand = new Group();
  scene.add(stand);
  let figure: ReturnType<typeof buildFigure> | null = null;
  let target = FRONT;
  let frame = 0;
  stand.rotation.y = FRONT;

  const draw = () => {
    INK.uniforms.width.value = 0.011;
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
      renderer.dispose();
    },
  };
  handle.resize();
  return handle;
}
