/**
 * The generic monster miniatures. Each stands on a madder base about one unit across and faces
 * +z, like the party's figures, and is built from the same inked pieces. Board code scales it.
 *
 * @module ui/board3d/monsters
 */

import {
  Color,
  ConeGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  SphereGeometry,
  TorusGeometry,
} from 'three';
import type { CreatureLook } from '../../game/state/GameStateManager';
import {
  at,
  buildFigure,
  hinge,
  limb,
  MELEE,
  paint,
  piece,
  plate,
  put,
  turned,
} from '../inventory/figure';
import { buildOf } from './bodies';

const FOE_BASE = '#8f3327';
const ALLY_BASE = '#efe9d6';
const HORN = '#e8dfc4';

const shade = (color: string, k: number) => `#${new Color(color).multiplyScalar(k).getHexString()}`;

function eyes(parent: Group, y: number, z: number, gap: number, r = 0.022) {
  for (const s of [-1, 1])
    put(parent, new Mesh(new SphereGeometry(r, 8, 6), paint('#ffe27a')), at(s * gap, y, z));
}

/** A pair of wings, hinged at the shoulder. Leathery points or feathers, at this size, look alike. */
function wings(parent: Group, y: number, z: number, span: number, color: string, lift = 0.45) {
  for (const s of [-1, 1]) {
    const w = plate(
      [
        [0, 0.05],
        [span * 0.45, span * 0.3],
        [span, span * 0.2],
        [span * 0.86, -span * 0.12],
        [span * 0.62, -span * 0.08],
        [span * 0.5, -span * 0.3],
        [span * 0.28, -span * 0.16],
        [0, -span * 0.22],
      ].map(([x, h]) => [x * s, h]),
      0.02,
      color,
    );
    // Swept back, and tilted so the broad side faces a camera that looks down.
    w.name = s < 0 ? 'wingR' : 'wingL';
    put(parent, w, at(s * 0.1, y, z), at(-0.75, s * 0.3, s * lift));
  }
}

/** Four legs, hinged at the hip; diagonal pairs share a name and swing together. */
function legs(parent: Group, hip: number, spots: [number, number][], r: number, color: string) {
  spots.forEach(([x, z], i) => {
    const { child } = hinge(parent, i === 0 || i === 3 ? 'legA' : 'legB', at(x, hip, z));
    limb(child, at(x, hip, z), at(x * 1.15, 0.09 + r, z), r, color);
    limb(child, at(x * 1.15, 0.07 + r, z), at(x * 1.15, 0.07 + r, z + 0.07), r * 1.05, color);
  });
}

function beast(color: string, horns: boolean): Group {
  const g = new Group();
  const dark = shade(color, 0.62);
  legs(
    g,
    0.5,
    [
      [-0.15, 0.24],
      [0.15, 0.24],
      [-0.15, -0.28],
      [0.15, -0.28],
    ],
    0.06,
    dark,
  );
  limb(g, at(0, 0.6, -0.26), at(0, 0.62, 0.2), 0.19, color);
  put(g, piece(new SphereGeometry(0.235, 16, 12), color), at(0, 0.66, 0.2));
  limb(g, at(0, 0.74, 0.28), at(0, 0.94, 0.42), 0.12, color);
  put(g, piece(new SphereGeometry(0.15, 16, 12), color), at(0, 1.0, 0.48));
  limb(g, at(0, 0.95, 0.52), at(0, 0.92, 0.68), 0.075, dark);
  eyes(g, 1.04, 0.6, 0.075);
  for (const s of [-1, 1]) {
    put(
      g,
      piece(new ConeGeometry(0.05, 0.13, 6), dark),
      at(s * 0.1, 1.15, 0.43),
      at(0, 0, -s * 0.3),
    );
    if (horns)
      put(
        g,
        piece(new ConeGeometry(0.035, 0.34, 6), HORN),
        at(s * 0.15, 1.22, 0.5),
        at(0.5, 0, -s * 0.6),
      );
  }
  limb(g, at(0, 0.66, -0.4), at(0, 0.52, -0.62), 0.045, dark);
  return g;
}

function dragon(color: string): Group {
  const g = new Group();
  const dark = shade(color, 0.6);
  const belly = '#e3cf98';
  legs(
    g,
    0.5,
    [
      [-0.2, 0.22],
      [0.2, 0.22],
      [-0.22, -0.2],
      [0.22, -0.2],
    ],
    0.075,
    dark,
  );
  limb(g, at(0, 0.56, -0.2), at(0, 0.6, 0.16), 0.22, color);
  put(g, piece(new SphereGeometry(0.2, 16, 12), belly), at(0, 0.58, 0.25));
  // Neck up and forward, tail round the edge of the base.
  const neck = [at(0, 0.72, 0.22), at(0, 1.0, 0.28), at(0, 1.22, 0.36)];
  limb(g, neck[0], neck[1], 0.115, color);
  limb(g, neck[1], neck[2], 0.095, color);
  const tail = [
    at(0, 0.52, -0.36),
    at(0.14, 0.32, -0.52),
    at(0.4, 0.2, -0.46),
    at(0.52, 0.18, -0.2),
  ];
  tail.slice(1).forEach((p, i) => limb(g, tail[i], p, 0.105 - i * 0.03, color));
  put(
    g,
    piece(new ConeGeometry(0.07, 0.16, 4), dark),
    at(0.54, 0.18, -0.08),
    at(Math.PI / 2, 0, 0),
  );
  put(g, piece(new SphereGeometry(0.135, 16, 12), color), at(0, 1.29, 0.4));
  limb(g, at(0, 1.27, 0.46), at(0, 1.22, 0.66), 0.08, color);
  eyes(g, 1.34, 0.51, 0.075, 0.026);
  for (const s of [-1, 1])
    put(
      g,
      piece(new ConeGeometry(0.035, 0.28, 6), HORN),
      at(s * 0.085, 1.42, 0.28),
      at(-0.95, 0, -s * 0.25),
    );
  for (const [y, z] of [
    [1.12, 0.22],
    [0.9, 0.13],
    [0.8, -0.02],
    [0.8, -0.2],
  ])
    put(g, piece(new ConeGeometry(0.04, 0.13, 4), dark), at(0, y, z), at(-0.5, 0, 0));
  wings(g, 0.82, -0.02, 0.95, dark);
  return g;
}

/** Things that fly for a living stand on a wire, the way flying miniatures do. */
function winged(color: string): Group {
  const g = new Group();
  const dark = shade(color, 0.62);
  limb(g, at(0, 0.09, 0), at(0, 0.7, 0), 0.014, '#8d958f');
  limb(g, at(0, 0.76, -0.12), at(0, 0.84, 0.12), 0.13, color);
  put(g, piece(new SphereGeometry(0.115, 14, 10), color), at(0, 0.98, 0.24));
  put(g, piece(new ConeGeometry(0.045, 0.14, 6), '#d9a83c'), at(0, 0.95, 0.39), at(1.75, 0, 0));
  eyes(g, 1.02, 0.33, 0.055);
  wings(g, 0.9, 0.04, 0.72, dark, 0.3);
  put(
    g,
    plate(
      [
        [-0.05, 0],
        [0.05, 0],
        [0.13, -0.26],
        [-0.13, -0.26],
      ],
      0.02,
      dark,
    ),
    at(0, 0.74, -0.2),
    at(1.2, 0, 0),
  );
  return g;
}

function serpent(color: string): Group {
  const g = new Group();
  const dark = shade(color, 0.62);
  for (const [r, y, t] of [
    [0.31, 0.19, 0.105],
    [0.22, 0.34, 0.095],
  ] as const)
    put(g, piece(new TorusGeometry(r, t, 10, 28), color), at(0, y, -0.04), at(Math.PI / 2, 0, 0));
  const spine = [at(0, 0.38, -0.2), at(0, 0.72, -0.16), at(0, 1.0, 0), at(0, 1.12, 0.16)];
  spine.slice(1).forEach((p, i) => limb(g, spine[i], p, 0.1 - i * 0.008, color));
  put(g, piece(new SphereGeometry(0.16, 14, 10), dark), at(0, 1.0, -0.03)).scale.set(
    1.35,
    1.25,
    0.4,
  );
  put(g, piece(new SphereGeometry(0.13, 14, 10), color), at(0, 1.16, 0.22)).scale.set(
    1,
    0.75,
    1.35,
  );
  eyes(g, 1.21, 0.33, 0.07);
  for (const s of [-1, 1])
    put(
      g,
      piece(new ConeGeometry(0.016, 0.1, 6), HORN),
      at(s * 0.045, 1.05, 0.35),
      at(Math.PI, 0, 0),
    );
  limb(g, at(0.4, 0.16, 0.02), at(0.36, 0.14, 0.3), 0.045, dark);
  return g;
}

function crawler(color: string): Group {
  const g = new Group();
  const dark = shade(color, 0.6);
  put(g, piece(new SphereGeometry(0.25, 16, 12), color), at(0, 0.46, -0.2)).scale.set(
    1,
    0.82,
    1.15,
  );
  put(g, piece(new SphereGeometry(0.17, 16, 12), dark), at(0, 0.42, 0.14));
  put(g, piece(new SphereGeometry(0.11, 14, 10), color), at(0, 0.44, 0.31));
  eyes(g, 0.5, 0.4, 0.05, 0.024);
  eyes(g, 0.45, 0.42, 0.025, 0.016);
  for (const s of [-1, 1]) {
    for (const [a, reach] of [
      [0.95, 0.44],
      [0.3, 0.46],
      [-0.3, 0.46],
      [-0.95, 0.44],
    ]) {
      const dir = at(Math.cos(a) * s, 0, Math.sin(a));
      const knee = dir
        .clone()
        .multiplyScalar(reach * 0.72)
        .setY(0.66);
      const foot = dir
        .clone()
        .multiplyScalar(reach * 1.18)
        .setY(0.12);
      limb(g, dir.clone().multiplyScalar(0.1).setY(0.42), knee, 0.034, dark);
      limb(g, knee, foot, 0.026, dark);
    }
    put(
      g,
      piece(new ConeGeometry(0.03, 0.16, 6), HORN),
      at(s * 0.06, 0.37, 0.43),
      at(1.9, 0, -s * 0.25),
    );
  }
  return g;
}

function blob(color: string): Group {
  const g = new Group();
  const lit = shade(color, 1.25);
  g.add(
    turned(
      [
        [0.46, 0.09],
        [0.45, 0.2],
        [0.36, 0.44],
        [0.27, 0.66],
        [0.15, 0.82],
        [0, 0.88],
      ],
      color,
    ),
  );
  for (const [x, y, z, r] of [
    [-0.3, 0.26, 0.22, 0.17],
    [0.32, 0.24, 0.12, 0.19],
    [0.12, 0.22, -0.32, 0.18],
  ])
    put(g, piece(new SphereGeometry(r, 14, 10), color), at(x, y, z));
  for (const [x, y, z, r] of [
    [-0.1, 0.72, 0.17, 0.05],
    [0.2, 0.48, 0.27, 0.06],
    [-0.24, 0.5, 0.2, 0.04],
  ])
    put(g, piece(new SphereGeometry(r, 10, 8), lit), at(x, y, z));
  eyes(g, 0.62, 0.28, 0.09, 0.045);
  for (const s of [-1, 1])
    put(g, new Mesh(new SphereGeometry(0.022, 8, 6), paint('#16181a')), at(s * 0.09, 0.62, 0.315));
  return g;
}

function blade(): Group {
  const g = new Group();
  limb(g, at(0, 0.09, 0), at(0, 0.5, 0), 0.014, '#8d958f');
  put(g, MELEE.longsword(true), at(0, 1.35, 0), at(0, 0, Math.PI));
  return g;
}

/** People-shaped foes wear the party's body: their own skin, the weapons in their stat block. */
function person(look: CreatureLook, color: string, giant: boolean, base: string): Group {
  const held = look.actions.map((a) => a.toLowerCase().replace(/ \(.*/, ''));
  const human =
    look.type === 'humanoid' &&
    !/goblin|orc|lizard|kobold|gnoll|bugbear|sahuagin|merfolk|were/i.test(look.name);
  return buildFigure({
    species: giant ? 'Goliath' : human ? 'Human' : 'Tiefling',
    cls: '',
    skin: human ? '#c0906a' : color,
    cloth: human ? color : shade(color, 0.55),
    base,
    weapon: held.find((a) => a in MELEE) ?? (giant ? 'greatclub' : undefined),
    ranged: held.find((a) => /bow$/.test(a)),
    armor: /knight|guard|veteran|gladiator|armor|hobgoblin|champion/i.test(look.name)
      ? 'chain mail'
      : undefined,
    shield: /guard\b|knight|gladiator|hobgoblin/i.test(look.name),
    magic: [],
    rings: 0,
    accessories: [],
  }).root;
}

export function buildMonster(look: CreatureLook, foe: boolean): Group {
  const b = buildOf(look);
  const base = foe ? FOE_BASE : ALLY_BASE;
  const root = new Group();
  if (b.body === 'humanoid' || b.body === 'giant') {
    const body = person(look, b.color, b.body === 'giant', base);
    root.userData.stride = body.userData.stride;
    root.add(body);
    if (b.horns)
      for (const s of [-1, 1])
        put(
          root,
          piece(new ConeGeometry(0.04, 0.28, 6), HORN),
          at(s * 0.14, 1.92, 0),
          at(0, 0, -s * 0.5),
        );
  } else {
    put(root, piece(new CylinderGeometry(0.5, 0.54, 0.09, 40), base), at(0, 0.045, 0));
    put(
      root,
      new Mesh(new CylinderGeometry(0.44, 0.44, 0.005, 40), paint('#59645a')),
      at(0, 0.092, 0),
    );
    const make = () =>
      b.body === 'beast'
        ? beast(b.color, b.horns)
        : b.body === 'dragon'
          ? dragon(b.color)
          : b.body === 'winged'
            ? winged(b.color)
            : b.body === 'serpent'
              ? serpent(b.color)
              : b.body === 'crawler'
                ? crawler(b.color)
                : b.body === 'blade'
                  ? blade()
                  : blob(b.color);
    if (b.swarm)
      for (const [x, z, turn] of [
        [0, 0.24, 0],
        [-0.25, -0.02, 0.6],
        [0.26, 0, -0.5],
        [0, -0.26, 0.2],
      ]) {
        const one = put(root, make(), at(x, 0.05, z), at(0, turn, 0));
        one.scale.setScalar(0.42);
      }
    else root.add(make());
  }
  if (b.wings && b.body !== 'dragon')
    wings(
      root,
      b.body === 'beast' ? 0.8 : 1.3,
      b.body === 'beast' ? 0 : -0.16,
      0.8,
      shade(b.color, 0.7),
    );
  return root;
}
