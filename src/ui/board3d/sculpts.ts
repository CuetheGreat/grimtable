/**
 * Creatures sculpted ahead of time (see `art/dragonsculpt.blood`), one mesh for each part that
 * moves. Their vertex colour says which pigment goes where, so one sculpt serves every colour.
 *
 * @module ui/board3d/sculpts
 */

import {
  BufferAttribute,
  BufferGeometry,
  Color,
  Mesh,
  type MeshStandardMaterial,
  type Object3D,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { GLOW, paint, pigment } from '../inventory/paint';
import heroes from './heroes.glb?url';

/** What the paint channels stand for: the ground colour, then the belly or tip, then the dark. */
export interface Inks {
  main: string;
  belly: string;
  dark: string;
}

const parts = new Map<string, BufferGeometry>();

export async function readSculpts(file: ArrayBuffer): Promise<void> {
  const { scene } = await new GLTFLoader().parseAsync(file, '');
  for (const o of scene.children) {
    if (!(o instanceof Mesh)) continue;
    const from = o.geometry as BufferGeometry;
    const g = new BufferGeometry().setIndex(from.index);
    // Out of the file's packed integers, which cannot be moved about without losing detail.
    for (const name of ['position', 'normal', 'color']) {
      const packed = from.getAttribute(name);
      const plain = new Float32Array(packed.count * 3);
      for (let i = 0; i < packed.count; i++)
        plain.set([packed.getX(i), packed.getY(i), packed.getZ(i)], i * 3);
      g.setAttribute(name, new BufferAttribute(plain, 3));
    }
    parts.set(o.name, g.scale(o.scale.x, o.scale.y, o.scale.z));
  }
}

export const loadSculpts = (src: string) =>
  fetch(src)
    .then((r) => r.arrayBuffer())
    .then(readSculpts);
let people: Promise<void> | null = null;
/** The parts people are made of. The inventory needs these without the rest of the board. */
export const loadPeople = () =>
  (people ??= loadSculpts(heroes).catch((e) => {
    people = null; // a dropped connection should not last the session
    throw e;
  }));

export const sculptsHave = (name: string) => parts.has(name);

/** One part, painted. `mirror` makes the left-hand one from the right. */
export function sculpted(name: string, inks: Inks, mirror = false): Mesh {
  const from = parts.get(name);
  if (!from) throw new Error(`no such sculpt: ${name}`);
  const g = from.clone();
  if (mirror) {
    for (const key of ['position', 'normal']) {
      const a = g.getAttribute(key);
      for (let i = 0; i < a.count; i++) a.setX(i, -a.getX(i));
    }
    const order = g.index!; // a mirror turns every face inside out
    for (let i = 0; i < order.count; i += 3) {
      const b = order.getX(i + 1);
      order.setX(i + 1, order.getX(i + 2));
      order.setX(i + 2, b);
    }
  }
  const [main, belly, dark] = [inks.main, inks.belly, inks.dark].map(pigment);
  const coat = g.getAttribute('color');
  const c = new Color();
  for (let i = 0; i < coat.count; i++) {
    c.copy(main).lerp(belly, coat.getX(i)).lerp(dark, coat.getY(i)).multiplyScalar(coat.getZ(i));
    coat.setXYZ(i, c.r, c.g, c.b);
  }
  const material = paint('#ffffff');
  material.color.set('#ffffff');
  material.vertexColors = true;
  const mesh = new Mesh(g, material);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

/** Adds one sculpted part to `to`, with the horn, teeth or claws that grow from it. */
export function grow(
  to: Object3D,
  name: string,
  hide: Inks,
  horn: Inks | null,
  {
    mirror = false,
    metal = false,
    magic = false,
    roughness = 0.56,
    defines = {} as Record<string, string>,
  } = {},
): void {
  const skin = sculpted(name, hide, mirror);
  const material = skin.material as MeshStandardMaterial;
  material.roughness = roughness;
  material.metalness = metal ? 0.85 : 0;
  if (magic) {
    material.emissive.set(GLOW);
    material.emissiveIntensity = 0.42;
  }
  material.defines = { ...material.defines, ...defines };
  to.add(skin);
  if (!horn) return;
  const bone = sculpted(`${name}-horn`, horn, mirror);
  (bone.material as MeshStandardMaterial).roughness = 0.42;
  to.add(bone);
}
