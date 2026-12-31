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
  type MeshStandardMaterial,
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
  MELEE,
  OURS,
  piece,
  put,
  shade,
  THEIRS,
} from '../inventory/figure';
import { buildOf } from './bodies';
import { mix } from './floor';
import { type Inks, sculpted } from './sculpts';

const TALON = '#2b2520';
const WEB = (color: string): Inks => ({
  main: shade(color, 0.6),
  belly: mix(color, '#e0a070', 0.3),
  dark: shade(color, 0.3),
});

/** One sculpted part and the horn, teeth or claws that grow from it. */
function grow(
  to: Group,
  name: string,
  hide: Inks,
  horn: Inks | null,
  { mirror = false, roughness = 0.56, defines = {} as Record<string, string> } = {},
) {
  const skin = put(to, sculpted(name, hide, mirror), at(0, 0, 0));
  const material = skin.material as MeshStandardMaterial;
  material.roughness = roughness;
  material.defines = { ...material.defines, ...defines };
  if (!horn) return;
  const bone = put(to, sculpted(`${name}-horn`, horn, mirror), at(0, 0, 0));
  (bone.material as MeshStandardMaterial).roughness = 0.42;
}

/** A pair of leather wings, hinged at the shoulder. */
function wings(parent: Group, y: number, z: number, scale: number, hide: Inks, web: Inks) {
  for (const s of [-1, 1]) {
    // Swept back, and tilted so the broad side faces a camera that looks down.
    const w = put(parent, new Group(), at(s * 0.1, y, z), at(-0.75, s * 0.3, s * 0.45));
    w.name = s < 0 ? 'wingR' : 'wingL';
    w.scale.setScalar(scale);
    const horn = { main: TALON, belly: HORN, dark: '#3a2f26' };
    grow(w, 'wing', hide, horn, { mirror: s < 0, defines: { SCALES: '52.0' } });
    grow(w, 'skin', web, null, { mirror: s < 0, roughness: 0.6 });
  }
}

function feathers(parent: Group, y: number, z: number, scale: number, down: Inks) {
  for (const s of [-1, 1]) {
    const w = put(parent, new Group(), at(s * 0.1, y, z), at(-0.75, s * 0.3, s * 0.3));
    w.name = s < 0 ? 'wingR' : 'wingL';
    w.scale.setScalar(scale);
    grow(w, 'hawk-wing', down, null, { mirror: s < 0, roughness: 0.85 });
  }
}

const FUR: { roughness: number; defines: Record<string, string> } = {
  roughness: 0.9,
  defines: { FUR: '1' },
};
const TOOTH = { main: TALON, belly: HORN, dark: '#15110e' };

/** Four legs hung at the hip; diagonal pairs share a name and swing together. */
function legs(g: Group, name: string, fore: Vector3, hind: Vector3, hide: Inks, look = FUR) {
  for (const s of [-1, 1]) {
    const mirror = s < 0;
    const hip = (v: Vector3) => at(s * v.x, v.y, v.z);
    const front = hinge(g, mirror ? 'legA' : 'legB', hip(fore)).child;
    grow(front, `${name}-fore`, hide, TOOTH, { ...look, mirror });
    const back = hinge(g, mirror ? 'legB' : 'legA', hip(hind)).child;
    grow(back, `${name}-hind`, hide, TOOTH, { ...look, mirror });
  }
}

type Spot = [number, number, number];
type Hunter = 'beast' | 'cat' | 'bear' | 'lizard';
/** Where each four-legged hunter is hinged, where its eyes sit, and how far its brow is from the wolf's. */
const HUNTERS: Record<
  Hunter,
  {
    part: string;
    jaw: [number, number];
    fore: Spot;
    hind: Spot;
    eye: [...Spot, number];
    brow: [number, number];
  }
> = {
  beast: {
    part: 'wolf',
    jaw: [0.94, 0.45],
    fore: [0.12, 0.6, 0.16],
    hind: [0.12, 0.54, -0.25],
    eye: [0.983, 0.558, 0.053, 0.015],
    brow: [0, 0],
  },
  cat: {
    part: 'cat',
    jaw: [0.85, 0.45],
    fore: [0.1, 0.6, 0.155],
    hind: [0.1, 0.55, -0.26],
    eye: [0.905, 0.548, 0.046, 0.014],
    brow: [-0.07, -0.01],
  },
  bear: {
    part: 'bear',
    jaw: [0.81, 0.48],
    fore: [0.13, 0.56, 0.17],
    hind: [0.13, 0.52, -0.26],
    eye: [0.855, 0.586, 0.052, 0.013],
    brow: [-0.1, 0.01],
  },
  lizard: {
    part: 'lizard',
    jaw: [0.375, 0.41],
    fore: [0.1, 0.35, 0.15],
    hind: [0.1, 0.35, -0.235],
    eye: [0.444, 0.466, 0.069, 0.014],
    brow: [-0.575, -0.05],
  },
};

function beast(kind: Hunter, color: string, horns: boolean, name: string): Group {
  const g = new Group();
  const { part, jaw, fore, hind, eye, brow } = HUNTERS[kind];
  const coat = { main: color, belly: mix(color, '#eadbbd', 0.6), dark: shade(color, 0.05) };
  const skin: typeof FUR =
    kind === 'lizard'
      ? { roughness: 0.6, defines: { SCALES: '60.0' } }
      : { ...FUR, defines: { ...FUR.defines, ...(/tiger/i.test(name) && { STRIPES: '1' }) } };
  grow(g, part, coat, TOOTH, skin);
  const mouth = { ...coat, dark: '#6e2a26' };
  grow(hinge(g, 'jaw', at(0, jaw[0], jaw[1])).child, `${part}-jaw`, mouth, TOOTH, {
    roughness: 0.6,
  });
  legs(g, part, at(...fore), at(...hind), coat, skin);
  if (horns) put(g, sculpted('rack', TOOTH), at(0, brow[0], brow[1]));
  if (/\blion|sphinx|manticore|chimera/i.test(name)) {
    const hair = { main: shade(color, 0.4), belly: color, dark: shade(color, 0.06) };
    grow(g, 'mane', hair, null, FUR);
  }
  if (/saber/i.test(name)) put(g, sculpted('sabers', TOOTH), at(0, 0, 0));
  eyes(g, ...eye);
  return g;
}

function horse(color: string, name: string): Group {
  const g = new Group();
  // The dark is mane, tail, muzzle and shins; the belly's colour is also the blaze on its face.
  const coat = /nightmare/i.test(name)
    ? { main: color, belly: '#5a1410', dark: '#e0581a' }
    : /unicorn|pegasus/i.test(name)
      ? { main: color, belly: '#ffffff', dark: '#a9b6c6' }
      : {
          main: color,
          belly: mix(color, '#f0e6d2', /horse|pony/i.test(name) ? 0.7 : 0.25),
          dark: shade(color, 0.05),
        };
  const sleek = { roughness: 0.62, defines: {} };
  grow(g, 'horse', coat, null, sleek);
  legs(g, 'horse', at(0.1, 0.64, 0.165), at(0.1, 0.66, -0.25), coat, sleek);
  if (/unicorn/i.test(name)) put(g, sculpted('spire', TOOTH), at(0, 0, 0));
  else if (/elk|deer/i.test(name)) put(g, sculpted('antlers', TOOTH), at(0, 0, 0));
  else if (/goat/i.test(name)) put(g, sculpted('rack', TOOTH), at(0, 0.156, -0.03)); // from the wolf's brow
  eyes(g, 1.112, 0.464, 0.053, 0.014);
  return g;
}

function rat(color: string): Group {
  const g = new Group();
  const coat = { main: color, belly: '#c98f82', dark: shade(color, 0.08) };
  grow(g, 'rat', coat, TOOTH, FUR);
  legs(g, 'rat', at(0.08, 0.26, 0.13), at(0.11, 0.25, -0.14), coat);
  eyes(g, 0.304, 0.372, 0.044, 0.012);
  g.scale.setScalar(1.25);
  g.position.y = -0.024; // its feet back on the base
  return g;
}

/** Sculpted, and hung on the same hinges as everything else. */
function dragon(color: string): Group {
  const g = new Group();
  const hide = { main: color, belly: mix(color, '#e2c08c', 0.62), dark: shade(color, 0.3) };
  const horn = { main: TALON, belly: HORN, dark: '#3a2f26' };
  const scales = { defines: { SCALES: '52.0' } };
  grow(g, 'body', hide, horn, scales);
  const eyes = put(
    g,
    sculpted('eyes', { main: '#ffd45a', belly: '#f07a1e', dark: '#120a06' }),
    at(0, 0, 0),
  );
  Object.assign(eyes.material, { emissive: new Color('#a83c08'), emissiveIntensity: 0.5 });
  grow(hinge(g, 'jaw', at(0, 1.235, 0.47)).child, 'jaw', hide, horn, scales);
  for (const s of [-1, 1]) {
    const mirror = s < 0;
    const fore = hinge(g, mirror ? 'legA' : 'legB', at(s * 0.16, 0.62, 0.15)).child;
    grow(fore, 'fore', hide, horn, { ...scales, mirror });
    const hind = hinge(g, mirror ? 'legB' : 'legA', at(s * 0.16, 0.5, -0.22)).child;
    grow(hind, 'hind', hide, horn, { ...scales, mirror });
  }
  wings(g, 0.8, 0.02, 1, hide, WEB(color));
  return g;
}

/** Things that fly for a living stand on a wire, the way flying miniatures do. */
function winged(color: string): Group {
  const g = new Group();
  limb(g, at(0, 0.09, 0), at(0, 0.7, 0), 0.01, '#8d958f');
  const down = { main: color, belly: mix(color, '#efe3c8', 0.7), dark: shade(color, 0.06) };
  grow(g, 'hawk', down, { main: TALON, belly: '#b98a35', dark: '#3a2f26' }, { roughness: 0.85 });
  feathers(g, 0.88, 0.04, 1, down);
  eyes(g, 1.026, 0.33, 0.052, 0.014);
  return g;
}

function bat(color: string): Group {
  const g = new Group();
  limb(g, at(0, 0.09, 0), at(0, 0.75, 0), 0.01, '#8d958f');
  const coat = { main: color, belly: mix(color, '#e0ab8c', 0.6), dark: shade(color, 0.05) };
  grow(g, 'bat', coat, TOOTH, FUR);
  wings(g, 0.86, 0.02, 0.72, coat, WEB(color));
  eyes(g, 0.98, 0.283, 0.041, 0.013);
  return g;
}

function serpent(color: string): Group {
  const g = new Group();
  const hide = { main: color, belly: mix(color, '#ead9a8', 0.65), dark: shade(color, 0.07) };
  const fang = { main: HORN, belly: HORN, dark: HORN };
  const scales = { roughness: 0.45, defines: { SCALES: '44.0' } };
  grow(g, 'snake', hide, fang, scales);
  const mouth = { ...hide, dark: '#8c2f2f' };
  grow(hinge(g, 'jaw', at(0, 1.17, 0.17)).child, 'snake-jaw', mouth, fang, { roughness: 0.45 });
  eyes(g, 1.186, 0.252, 0.055, 0.014);
  return g;
}

function crawler(color: string): Group {
  const g = new Group();
  const shell = { main: color, belly: mix(color, '#e6c98a', 0.65), dark: shade(color, 0.06) };
  const horn = { main: TALON, belly: HORN, dark: '#15110e' };
  grow(g, 'spider', shell, horn, { roughness: 0.6 });
  for (const s of [-1, 1]) grow(g, 'spider-legs', shell, horn, { mirror: s < 0, roughness: 0.55 });
  // Two big, two small above, two out at the side.
  eyes(g, 0.475, 0.288, 0.03, 0.017);
  eyes(g, 0.512, 0.262, 0.024, 0.011);
  eyes(g, 0.49, 0.262, 0.064, 0.011);
  return g;
}

/** `fed` leaves what it has eaten showing. */
function blob(color: string, fed: boolean): Group {
  const g = new Group();
  const slime = { main: color, belly: mix(color, '#f4ffd8', 0.45), dark: shade(color, 0.12) };
  const bone = { main: HORN, belly: HORN, dark: HORN };
  grow(g, 'ooze', slime, fed ? bone : null, { roughness: 0.18 });
  eyes(put(g, new Group(), at(0.02, 0, 0)), 0.86, 0.25, 0.06, 0.026); // its head is off centre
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
      b.body in HUNTERS
        ? beast(b.body as Hunter, b.color, b.horns, look.name)
        : b.body === 'horse'
          ? horse(b.color, look.name)
          : b.body === 'rat'
            ? rat(b.color)
            : b.body === 'bat'
              ? bat(b.color)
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
                        : blob(b.color, look.type === 'ooze');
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
  if (b.wings && b.body !== 'dragon') {
    const four = b.body in HUNTERS || b.body === 'horse';
    const hide = { main: b.color, belly: HORN, dark: shade(b.color, 0.3) };
    const [y, z] = four ? [0.74, 0.08] : [1.3, -0.16];
    if (look.type === 'celestial' || /griff/i.test(look.name)) feathers(root, y, z, 1, hide);
    else wings(root, y, z, 0.75, hide, WEB(b.color));
  }
  return root;
}
