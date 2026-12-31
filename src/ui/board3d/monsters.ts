/**
 * The generic monster miniatures. Each stands on a madder base about one unit across and faces
 * +z, like the party's figures, and is built from the same painted pieces. Board code scales it.
 *
 * @module ui/board3d/monsters
 */

import {
  Color,
  ConeGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  type MeshStandardMaterial,
  SphereGeometry,
  type Vector3,
} from 'three';
import type { CreatureLook } from '../../game/state/GameStateManager';
import {
  at,
  buildFigure,
  eyes,
  GROUND,
  HORN,
  hinge,
  limb,
  lump,
  MELEE,
  OURS,
  piece,
  plate,
  put,
  shade,
  THEIRS,
  tube,
  turned,
} from '../inventory/figure';
import { buildOf } from './bodies';
import { mix } from './floor';
import { sculpted } from './sculpts';

/** A pair of wings, hinged at the shoulder: a membrane hung from an arm and three long fingers. */
function wings(parent: Group, y: number, z: number, span: number, color: string, lift = 0.45) {
  for (const s of [-1, 1]) {
    const p = (x: number, h: number): [number, number] => [x * span * s, h * span];
    const tips = [p(1, 0.2), p(0.9, -0.16), p(0.56, -0.34), p(0.05, -0.26)];
    const wrist = p(0.45, 0.32);
    const edge: [number, number][] = [p(0, 0.05), wrist];
    tips.forEach((tip, k) => {
      if (k) {
        // The skin hangs slack from one finger to the next.
        const from = tips[k - 1];
        for (const t of [0.25, 0.5, 0.75]) {
          const slack = 0.34 * Math.sin(Math.PI * t);
          edge.push(
            [0, 1].map((a) => {
              const on = from[a] + (tip[a] - from[a]) * t;
              return on + (wrist[a] - on) * slack;
            }) as [number, number],
          );
        }
      }
      edge.push(tip);
    });
    const w = plate(edge, 0.012, color);
    const bone = shade(color, 0.6);
    limb(w, at(0, 0.03, 0), at(...wrist, 0), 0.03, bone, false, 0.02);
    for (const tip of tips.slice(0, 3))
      limb(w, at(...wrist, 0), at(...tip, 0), 0.017, bone, false, 0.006);
    // Swept back, and tilted so the broad side faces a camera that looks down.
    w.name = s < 0 ? 'wingR' : 'wingL';
    put(parent, w, at(s * 0.1, y, z), at(-0.75, s * 0.3, s * lift));
  }
}

/** Four legs, hinged at the hip; diagonal pairs share a name and swing together. */
function legs(parent: Group, hip: number, spots: [number, number][], r: number, color: string) {
  spots.forEach(([x, z], i) => {
    const { child } = hinge(parent, i === 0 || i === 3 ? 'legA' : 'legB', at(x, hip, z));
    // Fore legs bend forward at the knee, hind legs back at the hock.
    const knee = at(x * 1.15, hip * 0.55, z + (z > 0 ? 0.03 : -0.07));
    const foot = at(x * 1.15, 0.12, z + (z > 0 ? 0 : -0.02));
    limb(child, at(x, hip, z), knee, r * 1.5, color, false, r * 0.8);
    limb(child, knee, foot, r * 0.78, color, false, r * 0.6);
    limb(
      child,
      at(x * 1.15, 0.12, z),
      at(x * 1.15, 0.115, z + 0.07),
      r * 0.8,
      color,
      false,
      r * 0.6,
    );
    for (const c of [-1, 0, 1])
      put(
        child,
        piece(new ConeGeometry(r * 0.2, r * 0.8, 6), '#2a241e'),
        at(x * 1.15 + c * r * 0.42, 0.108, z + 0.07 + r * 0.8),
        at(1.9, 0, 0),
      );
  });
}

function beast(color: string, horns: boolean): Group {
  const g = new Group();
  const dark = shade(color, 0.55);
  legs(
    g,
    0.52,
    [
      [-0.12, 0.22],
      [0.12, 0.22],
      [-0.12, -0.28],
      [0.12, -0.28],
    ],
    0.05,
    color,
  );
  // Rump, a drawn-up belly, deep chest and neck in one line.
  tube(
    g,
    [
      at(0, 0.6, -0.4),
      at(0, 0.64, -0.24),
      at(0, 0.63, 0),
      at(0, 0.64, 0.2),
      at(0, 0.82, 0.36),
      at(0, 0.96, 0.44),
    ],
    [0.1, 0.17, 0.155, 0.205, 0.145, 0.11],
    color,
  );
  // Its hackles.
  for (let k = 0; k < 11; k++) {
    const t = k / 10;
    put(
      g,
      piece(new ConeGeometry(0.045, 0.15 - t * 0.05, 5), dark),
      at(((k % 3) - 1) * 0.035, 0.98 - t * 0.2, 0.34 - t * 0.52),
      at(-1.05 - t * 0.35, 0, 0),
    );
  }
  const head = lump(36, (v) => {
    const front = Math.max(0, v.z);
    const thin = 1 - 0.5 * front ** 1.2;
    v.set(v.x * 0.118 * thin, v.y * 0.108 * thin - 0.035 * front, v.z * (v.z > 0 ? 0.25 : 0.12));
  });
  put(g, piece(head, color), at(0, 1.01, 0.48));
  put(g, piece(new SphereGeometry(0.026, 10, 8), '#1d1917'), at(0, 0.985, 0.72));
  limb(g, at(0, 0.925, 0.52), at(0, 0.925, 0.65), 0.036, dark, false, 0.024); // the jaw
  for (const s of [-1, 1])
    put(
      g,
      piece(new ConeGeometry(0.009, 0.04, 6), HORN),
      at(s * 0.03, 0.935, 0.68),
      at(Math.PI, 0, 0),
    );
  eyes(g, 1.045, 0.575, 0.066, 0.017);
  for (const s of [-1, 1]) {
    const ear = put(
      g,
      piece(new ConeGeometry(0.042, 0.13, 8), dark),
      at(s * 0.072, 1.13, 0.43),
      at(-0.25, 0, -s * 0.3),
    );
    ear.scale.z = 0.5;
    if (horns)
      tube(
        g,
        [at(s * 0.06, 1.08, 0.46), at(s * 0.17, 1.2, 0.42), at(s * 0.22, 1.32, 0.52)],
        [0.034, 0.026, 0.006],
        HORN,
        0.08,
      );
  }
  tube(g, [at(0, 0.62, -0.38), at(0, 0.58, -0.54), at(0, 0.38, -0.62)], [0.04, 0.062, 0.015], dark);
  return g;
}

/** Sculpted, and hung on the same hinges as everything else, with one more at the jaw. */
function dragon(color: string): Group {
  const g = new Group();
  const hide = { main: color, belly: mix(color, '#e2c08c', 0.62), dark: shade(color, 0.3) };
  const horn = { main: '#2b2520', belly: HORN, dark: '#3a2f26' };
  const web = {
    main: shade(color, 0.6),
    belly: mix(color, '#e0a070', 0.3),
    dark: shade(color, 0.3),
  };
  const add = (to: Group, name: string, mirror = false) => {
    const skin = to.add(sculpted(name, hide, mirror)).children.at(-1) as Mesh;
    const material = skin.material as MeshStandardMaterial;
    material.roughness = 0.56;
    material.defines = { ...material.defines, SCALES: '52.0' };
    const bone = to.add(sculpted(`${name}-horn`, horn, mirror)).children.at(-1) as Mesh;
    (bone.material as MeshStandardMaterial).roughness = 0.42;
  };
  add(g, 'body');
  const eyes = put(
    g,
    sculpted('eyes', { main: '#ffd45a', belly: '#f07a1e', dark: '#120a06' }),
    at(0, 0, 0),
  );
  Object.assign(eyes.material, { emissive: new Color('#a83c08'), emissiveIntensity: 0.5 });
  add(hinge(g, 'jaw', at(0, 1.235, 0.47)).child, 'jaw');
  for (const s of [-1, 1]) {
    const left = s < 0;
    add(hinge(g, left ? 'legA' : 'legB', at(s * 0.16, 0.62, 0.15)).child, 'fore', left);
    add(hinge(g, left ? 'legB' : 'legA', at(s * 0.16, 0.5, -0.22)).child, 'hind', left);
    const w = put(g, new Group(), at(s * 0.1, 0.8, 0.02), at(-0.75, s * 0.3, s * 0.45));
    w.name = left ? 'wingR' : 'wingL';
    add(w, 'wing', left);
    const skin = put(w, sculpted('skin', web, left), at(0, 0, 0));
    (skin.material as MeshStandardMaterial).roughness = 0.6;
  }
  return g;
}

/** Things that fly for a living stand on a wire, the way flying miniatures do. */
function winged(color: string): Group {
  const g = new Group();
  const dark = shade(color, 0.55);
  limb(g, at(0, 0.09, 0), at(0, 0.7, 0), 0.01, '#8d958f');
  tube(
    g,
    [at(0, 0.7, -0.24), at(0, 0.77, -0.06), at(0, 0.86, 0.12), at(0, 0.98, 0.25)],
    [0.05, 0.125, 0.13, 0.075],
    color,
  );
  put(g, piece(new SphereGeometry(0.085, 18, 14), color), at(0, 1.01, 0.28)).scale.set(
    0.9,
    0.92,
    1.15,
  );
  tube(
    g,
    [at(0, 1.01, 0.35), at(0, 1.005, 0.43), at(0, 0.955, 0.475)],
    [0.036, 0.028, 0.004],
    '#a07c34',
  );
  eyes(g, 1.035, 0.345, 0.052, 0.015);
  wings(g, 0.88, 0.04, 0.76, dark, 0.3);
  for (const s of [-1, 1])
    tube(
      g,
      [at(s * 0.05, 0.7, 0), at(s * 0.06, 0.58, 0.05), at(s * 0.06, 0.54, 0.13)],
      [0.03, 0.014, 0.004],
      '#a07c34',
    );
  put(
    g,
    plate(
      [
        [-0.05, 0],
        [0.05, 0],
        [0.13, -0.26],
        [0.05, -0.3],
        [-0.05, -0.3],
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
  const dark = shade(color, 0.5);
  // Tail tip on the ground, two turns of coil, then up.
  const coil: Vector3[] = [];
  const thick: number[] = [];
  for (let k = 0; k <= 15; k++) {
    const t = k / 15;
    const a = 0.9 + t * Math.PI * 3.6;
    const r = 0.36 - 0.14 * t;
    coil.push(at(Math.cos(a) * r, 0.16 + 0.24 * t, Math.sin(a) * r - 0.03));
    thick.push(0.015 + 0.09 * Math.min(1, t * 2.4));
  }
  coil.push(at(0, 0.6, -0.17), at(0, 0.86, -0.11), at(0, 1.06, 0.02), at(0, 1.15, 0.16));
  thick.push(0.098, 0.088, 0.075, 0.066);
  tube(g, coil, thick, color, 0.03);
  const hood = lump(28, (v) => v.set(v.x * 0.17, v.y * 0.21, v.z * 0.05 - 0.05 * v.x * v.x));
  put(g, piece(hood, dark), at(0, 0.96, -0.01), at(0.35, 0, 0));
  const head = lump(32, (v) => {
    const front = Math.max(0, v.z);
    v.set(v.x * 0.105 * (1 - 0.4 * front), v.y * 0.066 * (1 - 0.35 * front), v.z * 0.17);
  });
  put(g, piece(head, color), at(0, 1.165, 0.24));
  eyes(g, 1.195, 0.315, 0.064, 0.015);
  for (const s of [-1, 1])
    put(
      g,
      piece(new ConeGeometry(0.009, 0.075, 6), HORN),
      at(s * 0.036, 1.095, 0.355),
      at(Math.PI, 0, 0),
    );
  return g;
}

function crawler(color: string): Group {
  const g = new Group();
  const dark = shade(color, 0.6);
  const belly = lump(40, (v) => {
    const hairs = 1 + 0.035 * Math.sin(v.y * 31) * Math.sin(Math.atan2(v.x, v.z) * 17);
    v.set(v.x * 0.24 * hairs, v.y * 0.2 * hairs, v.z * 0.29 * hairs);
  });
  put(g, piece(belly, color), at(0, 0.47, -0.22), at(0.2, 0, 0));
  put(g, piece(new SphereGeometry(0.15, 18, 14), dark), at(0, 0.41, 0.13)).scale.set(1, 0.72, 1.15);
  put(g, piece(new SphereGeometry(0.095, 16, 12), dark), at(0, 0.42, 0.3));
  eyes(g, 0.475, 0.37, 0.045, 0.014);
  eyes(g, 0.445, 0.395, 0.02, 0.012);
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
      limb(g, dir.clone().multiplyScalar(0.1).setY(0.42), knee, 0.036, dark, false, 0.026);
      limb(g, knee, foot, 0.027, dark, false, 0.008);
    }
    put(
      g,
      piece(new ConeGeometry(0.022, 0.13, 8), '#3a2c22'),
      at(s * 0.045, 0.36, 0.39),
      at(1.9, 0, -s * 0.25),
    );
  }
  return g;
}

function blob(color: string): Group {
  const g = new Group();
  const lit = shade(color, 1.2);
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
  eyes(g, 0.62, 0.29, 0.09, 0.03);
  // Wet through.
  g.traverse((o) => {
    if (o instanceof Mesh) (o.material as MeshStandardMaterial).roughness = 0.22;
  });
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
  const kin = giant
    ? 'Goliath'
    : human
      ? 'Human'
      : look.type === 'undead'
        ? 'Undead'
        : /lizard|kobold|sahuagin|dragon/i.test(look.name)
          ? 'Dragonborn'
          : /\borc/i.test(look.name)
            ? 'Orc'
            : look.type === 'humanoid'
              ? 'Goblin'
              : 'Tiefling';
  return buildFigure({
    species: kin,
    cls: '',
    skin: human ? '#c0906a' : color,
    cloth: human ? color : mix(color, '#4b3b2c', 0.72),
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
  const base = foe ? THEIRS : OURS;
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
          at(s * 0.1, 1.83, 0),
          at(0, 0, -s * 0.5),
        );
  } else {
    put(root, piece(new CylinderGeometry(0.5, 0.54, 0.09, 40), base), at(0, 0.045, 0));
    put(root, piece(new CylinderGeometry(0.46, 0.46, 0.005, 40), GROUND), at(0, 0.092, 0));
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
