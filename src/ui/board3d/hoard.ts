/**
 * A treasure room on the 3D board: the loot, each piece with the dark stones it would add lying in
 * front of it, and the stones in the bag laid out along the near edge.
 *
 * @module ui/board3d/hoard
 */

import {
  BoxGeometry,
  ConeGeometry,
  CylinderGeometry,
  Group,
  OctahedronGeometry,
  SphereGeometry,
  type MeshStandardMaterial,
  type Object3D,
  type Raycaster,
  type Scene,
} from 'three';
import { TRAY, type HoardView, type LootView } from '../../game/rooms/hoard';
import { at, discard, piece, put } from '../inventory/figure';

const WOOD = '#6b4526';
const GOLD = '#d9a93a';
/** Stones to a row of the tray. */
export const TRAY_ROW = 12;

function build({ kind, bites }: LootView): Group {
  const root = new Group();
  const disc = (x: number, y: number, z: number, tilt = 0) =>
    put(root, piece(new CylinderGeometry(0.07, 0.07, 0.02, 14), GOLD), at(x, y, z), at(tilt, 0, tilt));
  if (kind === 'coins') {
    put(root, piece(new ConeGeometry(0.3, 0.2, 18), GOLD), at(0, 0.1, 0));
    for (let k = 0; k < 14; k++) {
      const [turn, out] = [k * 2.4, 0.08 + (k % 5) * 0.065];
      disc(Math.cos(turn) * out, 0.23 - out * 0.62, Math.sin(turn) * out, 0.35 * Math.sin(k));
    }
  } else if (kind === 'vial') {
    put(root, piece(new SphereGeometry(0.13, 16, 12), '#a04a86', true), at(0, 0.13, 0));
    put(root, piece(new CylinderGeometry(0.045, 0.05, 0.15, 12), '#cfd8d6'), at(0, 0.3, 0));
    put(root, piece(new CylinderGeometry(0.05, 0.05, 0.05, 12), WOOD), at(0, 0.39, 0));
  } else if (kind === 'embers') {
    for (const [x, z, r] of [
      [0, 0, 0.17],
      [0.19, 0.08, 0.11],
      [-0.17, 0.1, 0.12],
      [0.03, -0.19, 0.1],
    ]) {
      const stone = piece(new OctahedronGeometry(r), '#d2571f');
      (stone.material as MeshStandardMaterial).emissive.set('#c03c0c');
      put(root, stone, at(x, r * 0.9, z), at(0, x * 9, 0));
    }
  } else if (kind === 'prize') {
    put(root, piece(new CylinderGeometry(0.26, 0.31, 0.16, 8), '#8b8172'), at(0, 0.08, 0));
    put(root, piece(new CylinderGeometry(0.11, 0.13, 0.04, 16), GOLD), at(0, 0.18, 0));
    put(root, piece(new CylinderGeometry(0.03, 0.03, 0.16, 10), GOLD), at(0, 0.27, 0));
    put(root, piece(new CylinderGeometry(0.17, 0.07, 0.2, 18, 1, true), GOLD), at(0, 0.44, 0));
  } else {
    put(root, piece(new BoxGeometry(0.56, 0.24, 0.36), WOOD), at(0, 0.12, 0));
    // Hinged at the back, so the one with teeth can gape.
    const lid = put(root, new Group(), at(0, 0.24, -0.18), at(bites ? -0.9 : 0, 0, 0));
    put(lid, piece(new BoxGeometry(0.56, 0.12, 0.36), WOOD), at(0, 0.06, 0.18));
    for (const x of [-0.2, 0.2])
      put(lid, piece(new BoxGeometry(0.05, 0.13, 0.38), '#8a8f94'), at(x, 0.065, 0.18));
    if (!bites) put(root, piece(new BoxGeometry(0.09, 0.11, 0.04), GOLD), at(0, 0.23, 0.19));
    else {
      put(root, piece(new BoxGeometry(0.5, 0.02, 0.3), '#8f1f1f'), at(0, 0.245, 0));
      for (let k = 0; k < 6; k++) {
        const x = -0.23 + k * 0.092;
        put(root, piece(new ConeGeometry(0.035, 0.12, 6), '#e8e0c8'), at(x, 0.29, 0.15));
        put(lid, piece(new ConeGeometry(0.035, 0.12, 6), '#e8e0c8'), at(x, -0.05, 0.33), at(Math.PI, 0, 0));
      }
    }
  }
  return root;
}

export function makeHoard(scene: Scene, W: number, H: number, color: (name: string) => string) {
  const loot = new Map<number, { key: string; root: Group }>();
  const pebble = (parent: Object3D, dark: boolean, x: number, z: number) =>
    put(
      parent,
      piece(new SphereGeometry(0.075, 12, 9), dark ? '#6e1414' : color('bone')),
      at(x, 0.09, z),
    );
  put(scene, piece(new BoxGeometry(TRAY - 0.1, 0.05, 0.86), WOOD), at(TRAY / 2, 0.02, H - 0.5));
  let stones = put(scene, new Group(), at(0, 0, 0));
  let bag = '';
  return {
    show(v: HoardView) {
      const live = new Set(v.loot.map((l) => l.square));
      for (const [i, { root }] of loot)
        if (!live.has(i)) {
          scene.remove(root);
          discard(root);
          loot.delete(i);
        }
      for (const l of v.loot) {
        const key = `${l.kind}${l.bites}`;
        const old = loot.get(l.square);
        if (old?.key === key) continue;
        if (old) {
          scene.remove(old.root);
          discard(old.root);
        }
        const root = put(
          scene,
          new Group(),
          at((l.square % W) + 0.5, 0, Math.floor(l.square / W) + 0.5),
        );
        put(root, build(l), at(0, 0, -0.1));
        if (!l.bites)
          for (let k = 0; k < l.noise; k++) pebble(root, true, (k - (l.noise - 1) / 2) * 0.19, 0.36);
        root.traverse((o) => (o.userData.square = l.square));
        loot.set(l.square, { key, root });
      }
      const next = `${v.noise}/${v.calm}`;
      if (next === bag) return;
      bag = next;
      scene.remove(stones);
      discard(stones);
      stones = put(scene, new Group(), at(0, 0, 0));
      for (let k = 0; k < v.noise + v.calm; k++)
        pebble(
          stones,
          k < v.noise,
          0.2 + (k % TRAY_ROW) * ((TRAY - 0.4) / (TRAY_ROW - 1)),
          H - 0.78 + Math.floor(k / TRAY_ROW) * 0.24,
        );
    },
    /** The square of the piece the pointer is on. */
    under(pointer: Raycaster): number | undefined {
      const hit = pointer.intersectObjects(
        [...loot.values()].map((l) => l.root),
        true,
      )[0];
      return hit?.object.userData.square as number | undefined;
    },
  };
}
