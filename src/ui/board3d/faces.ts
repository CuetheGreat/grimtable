/**
 * The Riddle Door on the 3D board: a row of carved heads down the left side. Their eyes say what
 * is known of them: shut while they are silent, and lit green or red once they are found out.
 *
 * @module ui/board3d/faces
 */

import {
  BoxGeometry,
  ConeGeometry,
  Group,
  MeshBasicMaterial,
  Mesh,
  SphereGeometry,
  type MeshStandardMaterial,
  type Raycaster,
  type Scene,
} from 'three';
import type { FaceView } from '../../game/rooms/stoneFaces';
import { at, piece, put } from '../inventory/figure';

export function makeFaces(scene: Scene, W: number, count: number, color: (name: string) => string) {
  const heads = Array.from({ length: count }, (_, f) => {
    const root = put(scene, new Group(), at(0.5, 0, f + 0.5));
    put(root, piece(new BoxGeometry(0.76, 0.16, 0.76), color('slab-2')), at(0, 0.08, 0));
    // Leaning back and turned toward the near side: that is where the reader is.
    const turn = put(root, new Group(), at(0, 0.36, 0), at(0, 0.4, 0));
    const head = put(turn, new Group(), at(0, 0, 0), at(-0.75, 0, 0));
    const block = put(
      head,
      piece(new BoxGeometry(0.62, 0.66, 0.4), color('line-lit')),
      at(0, 0, 0),
    );
    put(head, piece(new BoxGeometry(0.66, 0.09, 0.1), color('line-lit')), at(0, 0.24, 0.22));
    put(head, piece(new ConeGeometry(0.08, 0.24, 4), color('line-lit')), at(0, 0.02, 0.23));
    const mouth = put(
      head,
      new Mesh(new BoxGeometry(0.3, 0.05, 0.04), new MeshBasicMaterial({ color: color('edge') })),
      at(0, -0.19, 0.2),
    );
    const eyes = new MeshBasicMaterial({ color: color('edge') });
    for (const x of [-0.17, 0.17])
      put(head, new Mesh(new SphereGeometry(0.07, 12, 10), eyes), at(x, 0.12, 0.2));
    root.traverse((o) => (o.userData.square = f * W));
    return { root, block, mouth, eyes };
  });
  return {
    show(faces: FaceView[]) {
      faces.forEach((f, k) => {
        const { block, mouth, eyes } = heads[k];
        eyes.color.set(
          color(
            f.known === 'true'
              ? 'verd-lit'
              : f.known === 'false'
                ? 'oxblood-lit'
                : f.words
                  ? 'bone'
                  : 'edge',
          ),
        );
        mouth.scale.y = f.words ? 2.4 : 1;
        (block.material as MeshStandardMaterial).color.set(color(f.wrong ? 'slab-2' : 'line-lit'));
      });
    },
    /** The square of the face the pointer is on. */
    under(pointer: Raycaster): number | undefined {
      const hit = pointer.intersectObjects(
        heads.map((h) => h.root),
        true,
      )[0];
      return hit?.object.userData.square as number | undefined;
    },
  };
}
