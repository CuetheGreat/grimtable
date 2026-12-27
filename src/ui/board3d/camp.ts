/**
 * A camp on the 3D board: the fire, as high as the wood left for it, with that wood stacked beside
 * it, and a thing to stand at for every job.
 *
 * @module ui/board3d/camp
 */

import {
  BoxGeometry,
  ConeGeometry,
  CylinderGeometry,
  DodecahedronGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  PointLight,
  SphereGeometry,
  type Raycaster,
  type Scene,
} from 'three';
import { PLACES, eyesAt, type CampView } from '../../game/rooms/camp';
import { at, piece, put } from '../inventory/figure';

type Track = (wait: number, ms: number, run: (t: number) => void) => void;

const WOOD = '#6b4526';
const BARK = '#4d3420';
const ROCK = '#8b8172';
const IRON = '#3c3f42';

export function makeCamp(scene: Scene, W: number, track: Track) {
  const roots: Group[] = [];
  const place = (square: number) => {
    const root = put(scene, new Group(), at((square % W) + 0.5, 0, Math.floor(square / W) + 0.5));
    root.userData.square = square;
    roots.push(root);
    return root;
  };
  const log = (parent: Group, x: number, y: number, z: number, turn = 0, long = 0.5) =>
    put(
      parent,
      piece(new CylinderGeometry(0.06, 0.065, long, 9), WOOD),
      at(x, y, z),
      at(0, turn, Math.PI / 2),
    );

  /* -- the fire, ringed with stones -- */
  const fire = place(PLACES.tale);
  for (let k = 0; k < 9; k++) {
    const turn = (k / 9) * Math.PI * 2;
    put(
      fire,
      piece(new DodecahedronGeometry(0.085), ROCK),
      at(Math.cos(turn) * 0.34, 0.05, Math.sin(turn) * 0.34),
      at(turn, turn, 0),
    );
  }
  log(fire, 0, 0.07, 0, 0.5);
  log(fire, 0, 0.11, 0, 2.1);
  const flames = put(fire, new Group(), at(0, 0.1, 0));
  for (const [x, z, r, h, c] of [
    [0, 0, 0.17, 0.62, '#ff7a1f'],
    [0.11, 0.05, 0.1, 0.4, '#e0401a'],
    [-0.11, 0.04, 0.11, 0.44, '#ff7a1f'],
    [0.01, -0.1, 0.1, 0.38, '#e0401a'],
    [0.01, 0.07, 0.09, 0.36, '#ffd25a'],
  ] as const)
    put(
      flames,
      new Mesh(new ConeGeometry(r, h, 7), new MeshBasicMaterial({ color: c })),
      at(x, h / 2, z),
    );
  const glow = put(fire, new PointLight('#ff9a4a', 0, 11, 1.5), at(0, 1.1, 0));
  // Stacked to the left of it, where they can be counted.
  const stack = Array.from({ length: 9 }, (_, k) =>
    log(fire, -0.62, 0.07 + Math.floor(k / 3) * 0.12, -0.16 + (k % 3) * 0.14, 0, 0.42),
  );

  /* -- something to stand at for each job -- */
  const tree = place(PLACES.gather);
  put(
    tree,
    piece(new CylinderGeometry(0.13, 0.17, 0.95, 9), BARK),
    at(0, 0.17, -0.1),
    at(0, 0.3, 1.5),
  );
  for (const [x, turn] of [
    [-0.2, 0.7],
    [0.12, -0.6],
    [0.3, 0.5],
  ])
    put(
      tree,
      piece(new CylinderGeometry(0.02, 0.045, 0.45, 6), BARK),
      at(x, 0.42, -0.1),
      at(turn, 0, turn / 2),
    );

  const rock = place(PLACES.watch);
  put(rock, piece(new DodecahedronGeometry(0.34), ROCK), at(-0.04, 0.2, -0.08), at(0.4, 0.3, 0));
  put(rock, piece(new DodecahedronGeometry(0.2), ROCK), at(0.25, 0.12, 0.12), at(0, 0.8, 0.4));
  put(rock, piece(new CylinderGeometry(0.02, 0.02, 0.5, 6), WOOD), at(0.05, 0.65, -0.1));
  put(
    rock,
    new Mesh(new SphereGeometry(0.07, 10, 8), new MeshBasicMaterial({ color: '#ffd25a' })),
    at(0.05, 0.9, -0.1),
  );

  const pot = place(PLACES.cook);
  for (let k = 0; k < 3; k++) {
    const turn = (k / 3) * Math.PI * 2;
    put(
      pot,
      piece(new CylinderGeometry(0.018, 0.018, 0.78, 6), WOOD),
      at(Math.cos(turn) * 0.16, 0.36, Math.sin(turn) * 0.16 - 0.08),
      at(-Math.sin(turn) * 0.42, 0, Math.cos(turn) * 0.42),
    );
  }
  put(pot, piece(new SphereGeometry(0.17, 16, 10, 0, Math.PI * 2, 1.1), IRON), at(0, 0.24, -0.08));
  put(pot, piece(new CylinderGeometry(0.15, 0.15, 0.02, 16), '#b8742c'), at(0, 0.3, -0.08));

  const bench = place(PLACES.brew);
  put(bench, piece(new BoxGeometry(0.66, 0.06, 0.36), WOOD), at(0, 0.3, -0.08));
  for (const x of [-0.27, 0.27])
    put(bench, piece(new BoxGeometry(0.06, 0.28, 0.3), WOOD), at(x, 0.14, -0.08));
  for (const [x, c, tall] of [
    [-0.2, '#5f8a3e', 0.16],
    [0, '#a04a86', 0.22],
    [0.19, '#3f7fa0', 0.14],
  ] as const) {
    put(
      bench,
      piece(new CylinderGeometry(0.06, 0.07, tall, 12), c, true),
      at(x, 0.33 + tall / 2, -0.08),
    );
    put(bench, piece(new CylinderGeometry(0.03, 0.03, 0.06, 10), WOOD), at(x, 0.36 + tall, -0.08));
  }

  const cairn = place(PLACES.pray);
  for (const [y, r] of [
    [0.1, 0.24],
    [0.28, 0.18],
    [0.43, 0.13],
    [0.55, 0.09],
  ])
    put(cairn, piece(new DodecahedronGeometry(r), ROCK), at(0, y, -0.08), at(0, y * 9, 0)).scale.y =
      0.6;

  /* -- what is out there: shapes in the dark, and their eyes -- */
  const glint = new MeshBasicMaterial();
  const shapes = eyesAt(0).map((square, k) => {
    const shape = put(scene, new Group(), at(0, 0, Math.floor(square / W) + 0.5));
    put(shape, piece(new SphereGeometry(0.26, 14, 10), '#0b0d0c'), at(0.1, 0.24, 0)).scale.set(
      1.3,
      0.85,
      0.8,
    );
    for (const z of [-0.075, 0.075])
      put(
        shape,
        new Mesh(new SphereGeometry(0.042, 10, 8), glint),
        at(-0.24, 0.34, z + (k - 1) * -0.03),
      );
    return shape;
  });
  const standAt = (near: number) =>
    shapes.forEach((s, k) => (s.position.x = (eyesAt(near)[k] % W) + 0.5 + (k === 1 ? 0 : 0.25)));

  let shown: CampView | null = null;
  // Whatever is part of a job is that job's square to the pointer.
  for (const root of roots) root.traverse((o) => (o.userData.square = root.userData.square));

  return {
    show(v: CampView, lively: boolean) {
      const was = shown?.near ?? v.near;
      shown = v;
      if (lively && was !== v.near) track(0, 900, (t) => standAt(was + (v.near - was) * t));
      else standAt(v.near);
      glint.color.set(v.kin === 'raiders' ? '#ff5a3c' : v.kin ? '#b6e84a' : '#ffe9a8');
      stack.forEach((l, k) => (l.visible = k < v.logs));
      const high = 0.4 + 0.45 * v.fire;
      flames.scale.set(0.75 + 0.17 * v.fire, high, 0.75 + 0.17 * v.fire);
      glow.intensity = 4 + 9 * v.fire;
      glow.distance = 4 + 4 * v.fire;
      cairn.visible = v.cursed;
    },
    /** The square of the thing the pointer is on. */
    under(pointer: Raycaster): number | undefined {
      const hit = pointer.intersectObjects(
        roots.filter((r) => r.visible),
        true,
      )[0];
      return hit?.object.userData.square as number | undefined;
    },
  };
}
