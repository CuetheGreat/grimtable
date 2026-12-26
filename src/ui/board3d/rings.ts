/**
 * The Sigil Lock on the 3D board: stone rings stepped one inside the other, each turning under its
 * own sigil, and the gate they have to be brought round to.
 *
 * @module ui/board3d/rings
 */

import {
  AdditiveBlending,
  BoxGeometry,
  ConeGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  OctahedronGeometry,
  type MeshStandardMaterial,
  type Raycaster,
  type Scene,
} from 'three';
import { NOTCHES, type Drag, type RingView } from '../../game/rooms/sigilLock';
import { at, piece, put } from '../inventory/figure';

const STEP = 0.13;
const TURN = (Math.PI * 2) / NOTCHES;

type Track = (wait: number, ms: number, run: (t: number) => void) => void;

export function makeRings(
  scene: Scene,
  count: number,
  color: (name: string) => string,
  track: Track,
) {
  const mid = count + 0.5;
  const tint = (m: Mesh, name: string) =>
    (m.material as MeshStandardMaterial).color.set(color(name));
  const glow = (name: string, opacity: number) =>
    new MeshBasicMaterial({
      color: color(name),
      transparent: true,
      opacity,
      blending: AdditiveBlending,
      depthWrite: false,
    });

  const rings = Array.from({ length: count }, (_, r) => {
    const top = STEP * (count - r);
    const root = put(scene, new Group(), at(mid, 0, mid));
    const disc = piece(new CylinderGeometry(r + 1.46, r + 1.46, top, 64), color('slab-2'));
    put(root, disc, at(0, top / 2, 0));
    // Notches cut in the stone, so a turn can be seen all the way round.
    for (let k = 1; k < NOTCHES; k++) {
      const spoke = put(root, new Group(), at(0, 0, 0), at(0, k * TURN, 0));
      const cut = new Mesh(new BoxGeometry(0.07, 0.02, 0.5), new MeshBasicMaterial());
      cut.material.color.set(color('edge'));
      put(spoke, cut, at(0, top + 0.005, -(r + 1)));
    }
    const sigil = piece(new OctahedronGeometry(0.21), color('ash'));
    put(root, sigil, at(0, top + 0.26, -(r + 1)));
    const flame = new Mesh(new ConeGeometry(0.2, 0.75, 8), glow('brass-lit', 0.6));
    put(root, flame, at(0, top + 0.6, -(r + 1)));
    // Where the sigil would go, on a carrier of its own so it can stand at any notch.
    const ghost = put(scene, new Group(), at(mid, 0, mid));
    const shade = new Mesh(new OctahedronGeometry(0.2), glow('bone', 0.55));
    put(ghost, shade, at(0, top + 0.26, -(r + 1)));
    ghost.visible = false;
    // The gate's own lane, which does not turn.
    const lane = new Mesh(new BoxGeometry(0.62, 0.01, 0.9), glow('brass', 0.32));
    put(scene, lane, at(mid, top + 0.012, mid - (r + 1)));
    root.traverse((o) => (o.userData.ring = r));
    return { root, disc, sigil, flame, ghost, notch: -1 };
  });
  for (const x of [-0.55, 0.55])
    put(scene, piece(new BoxGeometry(0.2, 1.1, 0.2), color('line-lit')), at(mid + x, 0.55, -0.08));
  const lintel = piece(new BoxGeometry(1.5, 0.2, 0.26), color('line-lit'));
  put(scene, lintel, at(mid, 1.15, -0.08));

  let squares: number[] = [];
  return {
    show(views: RingView[], ghosts: Drag[], lively: boolean) {
      squares = views.map((v) => v.square);
      const open = views.every((v) => v.lit);
      views.forEach((v, r) => {
        const ring = rings[r];
        const dress = () => {
          ring.flame.visible = v.lit;
          tint(
            ring.sigil,
            open ? 'verd-lit' : v.lit ? 'brass-lit' : v.drags ? 'bone' : 'violet-lit',
          );
          tint(ring.disc, v.held ? 'verd' : r % 2 ? 'line-lit' : 'slab-2');
          tint(lintel, open ? 'verd-lit' : 'line-lit');
        };
        if (ring.notch === v.notch) dress();
        else {
          const from = ring.root.rotation.y;
          const full = Math.PI * 2;
          const left = -v.notch * TURN - from;
          const by = left - Math.round(left / full) * full; // the short way round
          const turn = (t: number) => {
            ring.root.rotation.y = from + by * t;
            if (t === 1) dress();
          };
          if (lively && ring.notch >= 0) {
            ring.flame.visible = false;
            track(0, 320, (t) => turn(t * t * (3 - 2 * t)));
          } else turn(1);
        }
        ring.notch = v.notch;
      });
      rings.forEach((ring, r) => {
        const g = ghosts.find(([o]) => o === r);
        ring.ghost.visible = !!g;
        if (g) ring.ghost.rotation.y = -(views[r].notch + g[1]) * TURN;
      });
    },
    /** The square of the sigil whose ring the pointer is on. */
    under(pointer: Raycaster): number | undefined {
      const hit = pointer.intersectObjects(
        rings.map((r) => r.root),
        true,
      )[0];
      return hit && squares[hit.object.userData.ring as number];
    },
  };
}
