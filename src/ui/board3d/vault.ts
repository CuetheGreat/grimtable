/**
 * The Sealed Vault on the 3D board: a round door, the four dials in front of it and the lever that
 * tries them. The dials' tops carry the same painted sheet as the rest of the board.
 *
 * @module ui/board3d/vault
 */

import {
  BoxGeometry,
  CircleGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  SphereGeometry,
  TorusGeometry,
  type MeshStandardMaterial,
  type Raycaster,
  type Scene,
  type Texture,
} from 'three';
import { DIALS, type VaultView } from '../../game/rooms/codeVault';
import { at, piece, put } from '../inventory/figure';

/** How far the door stands above the board, for the camera. */
export const DOOR = 2.3;
const TALL = 0.3;
const SHUT = -0.45;

type Track = (wait: number, ms: number, run: (t: number) => void) => void;
const ease = (t: number) => t * t * (3 - 2 * t);

export function makeVault(
  scene: Scene,
  sheet: Texture,
  W: number,
  H: number,
  color: (name: string) => string,
  track: Track,
) {
  const mid = 1 + DIALS / 2;
  const flat = (name: string) => new MeshBasicMaterial({ color: color(name) });

  /* -- the door, in its frame -- */
  for (const x of [-1, 1])
    put(
      scene,
      piece(new BoxGeometry(0.7, DOOR, 0.4), color('line-lit')),
      at(mid + x * 1.4, DOOR / 2, -0.5),
    );
  put(scene, piece(new BoxGeometry(3.5, 0.24, 0.5), color('line-lit')), at(mid, DOOR, -0.5));
  const inside = new Mesh(new BoxGeometry(2.2, DOOR, 0.02), flat('edge'));
  put(scene, inside, at(mid, DOOR / 2, -0.68));
  const hinge = put(scene, new Group(), at(mid - 1.03, 1.12, -0.36));
  const leaf = put(hinge, new Group(), at(1.03, 0, 0));
  const upright = at(Math.PI / 2, 0, 0);
  put(
    leaf,
    piece(new CylinderGeometry(1.03, 1.03, 0.2, 40), color('slab-2')),
    at(0, 0, 0),
    upright,
  );
  put(
    leaf,
    piece(new CylinderGeometry(0.74, 0.74, 0.08, 40), color('ash')),
    at(0, 0, 0.13),
    upright,
  );
  const bolts = Array.from({ length: DIALS }, (_, k) => {
    const spoke = put(leaf, new Group(), at(0, 0, 0), at(0, 0, (k + 0.5) * (Math.PI / 2)));
    return put(spoke, piece(new BoxGeometry(0.17, 0.36, 0.12), color('brass')), at(0, 0.88, 0.14));
  });
  const wheel = put(leaf, new Group(), at(0, 0, 0.26));
  put(wheel, piece(new TorusGeometry(0.4, 0.05, 8, 28), color('brass')), at(0, 0, 0));
  for (let k = 0; k < 3; k++)
    put(
      wheel,
      piece(new BoxGeometry(0.07, 0.8, 0.07), color('brass')),
      at(0, 0, 0),
      at(0, 0, (k * Math.PI) / 3),
    );

  /* -- the dials -- */
  const dials = Array.from({ length: DIALS }, (_, d) => {
    const x = d + 1;
    const root = put(scene, new Group(), at(x + 0.5, 0, 0.5));
    const drum = put(
      root,
      piece(new CylinderGeometry(0.46, 0.48, TALL, 32), color('line-lit')),
      at(0, TALL / 2, 0),
    );
    const face = new CircleGeometry(0.43, 32);
    const [p, uv] = [face.getAttribute('position'), face.getAttribute('uv')];
    for (let v = 0; v < uv.count; v++)
      uv.setXY(v, (x + 0.5 + p.getX(v)) / W, 1 - (0.5 - p.getY(v)) / H);
    put(
      root,
      new Mesh(face, new MeshBasicMaterial({ map: sheet })),
      at(0, TALL + 0.012, 0),
      at(-Math.PI / 2, 0, 0),
    );
    root.traverse((o) => (o.userData.square = x));
    return { root, drum };
  });

  /* -- the lever -- */
  const stand = put(scene, new Group(), at(W - 0.5, 0, 0.5));
  put(stand, piece(new BoxGeometry(0.62, 0.22, 0.62), color('line-lit')), at(0, 0.11, 0));
  const arm = put(stand, new Group(), at(0, 0.2, 0), at(SHUT, 0, 0));
  put(arm, piece(new CylinderGeometry(0.05, 0.06, 0.8, 10), color('ash')), at(0, 0.4, 0));
  put(arm, piece(new SphereGeometry(0.14, 14, 12), color('oxblood-lit')), at(0, 0.84, 0));
  stand.traverse((o) => (o.userData.square = W - 1));

  let shown: VaultView | null = null;
  return {
    show(v: VaultView, lively: boolean) {
      const was = shown;
      shown = v;
      const play = (wait: number, ms: number, run: (t: number) => void) =>
        lively && was ? track(wait, ms, run) : run(1);
      dials.forEach(({ root, drum }, d) => {
        (drum.material as MeshStandardMaterial).color.set(
          color(v.locked[d] || v.open ? 'brass' : 'line-lit'),
        );
        if (was && was.dials[d] !== v.dials[d])
          play(0, 260, (t) => (root.rotation.y = (1 - ease(t)) * (Math.PI / 2)));
      });
      if (was && v.pulled !== was.pulled)
        play(0, 420, (t) => (arm.rotation.x = SHUT + Math.sin(t * Math.PI) * 1.2));
      if (v.open && !was?.open) {
        inside.material.color.set(color('brass-lit')); // nothing shows of it until there is something to see
        play(150, 500, (t) => {
          wheel.rotation.z = -ease(t) * Math.PI;
          for (const b of bolts) b.position.y = 0.88 - 0.26 * ease(t);
        });
        play(650, 800, (t) => (hinge.rotation.y = -ease(t) * 1.75));
      }
    },
    /** The square of the dial or lever the pointer is on. */
    under(pointer: Raycaster): number | undefined {
      const hit = pointer.intersectObjects([...dials.map((d) => d.root), stand], true)[0];
      return hit?.object.userData.square as number | undefined;
    },
  };
}
