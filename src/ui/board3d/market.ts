/**
 * A goblin market on the 3D board: the counter down the left, where anything is bought and sold,
 * three stalls along the back with one fine thing on each, and a bell that says how long is left.
 * Everything tall is in the back row or off the board, so nobody stands hidden behind it.
 *
 * @module ui/board3d/market
 */

import {
  BoxGeometry,
  CylinderGeometry,
  ConeGeometry,
  DoubleSide,
  CircleGeometry,
  Group,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  OctahedronGeometry,
  PointLight,
  SphereGeometry,
  TorusGeometry,
  Vector2,
  type Object3D,
  type Raycaster,
  type Scene,
} from 'three';
import { TUNING } from '../../game/config/tuning';
import type { WorkKind } from '../../game/rooms/forge';
import { SPOTS, STALLS, isOpen, trailOf, type MarketView } from '../../game/rooms/market';
import { MELEE, at, piece, put } from '../inventory/figure';
import { buildMonster } from './monsters';

const { BELLS } = TUNING.MARKET;
const WOOD = '#6b4526';
const DARK = '#4d3420';
const IRON = '#3c3f42';
const BRASS = '#b98a3a';
const CANVAS = '#d8cba8';
const CLOTHS = ['#8e2f2a', '#2f6a72', '#6a4a8a'];
const STEEL = '#7f8a92';

export function makeMarket(scene: Scene, W: number) {
  const roots: Group[] = [];
  const place = (square: number, x = 0.5) => {
    const root = put(scene, new Group(), at((square % W) + x, 0, Math.floor(square / W) + 0.5));
    root.userData.square = square;
    roots.push(root);
    return root;
  };
  const box = (
    to: Object3D,
    w: number,
    h: number,
    d: number,
    c: string,
    x: number,
    y: number,
    z: number,
  ) => put(to, piece(new BoxGeometry(w, h, d), c), at(x, y, z));
  const glow = (color: string) => new MeshBasicMaterial({ color });
  const goblin = (to: Object3D, name: string, x: number, z: number, turn = 0) => {
    const g = buildMonster(
      { name, type: 'humanoid', size: 'Small', flies: false, actions: [] },
      false,
    );
    g.scale.setScalar(0.8);
    put(to, g, at(x, 0, z), at(0, turn, 0));
  };

  /* -- the counter: a shelf to buy from, whoever keeps it, and scales to sell on -- */
  const shelf = place(SPOTS.shelf);
  box(shelf, 0.9, 1.1, 0.08, DARK, 0, 0.55, -0.42);
  for (const y of [0.32, 0.66, 1]) box(shelf, 0.9, 0.04, 0.3, WOOD, 0, y, -0.26);
  for (let k = 0; k < 12; k++) {
    const tall = 0.13 + (k % 3) * 0.03;
    const color = ['#b3352c', '#3f7fa0', '#5f8a3e', '#a04a86', '#d08a2e'][(k * 3) % 5];
    const [x, y] = [-0.33 + (k % 4) * 0.22, [0.34, 0.68, 1.02][Math.floor(k / 4)]];
    put(
      shelf,
      piece(new CylinderGeometry(0.05, 0.065, tall, 10), color),
      at(x, y + tall / 2, -0.22),
    );
    put(
      shelf,
      piece(new CylinderGeometry(0.025, 0.025, 0.05, 8), WOOD),
      at(x, y + tall + 0.02, -0.22),
    );
  }
  goblin(place(SPOTS.keeper), 'Goblin', -0.1, 0.1, 0.9);
  const table = place(SPOTS.scales);
  box(table, 0.8, 0.07, 0.7, WOOD, 0, 0.32, 0);
  for (const x of [-0.33, 0.33])
    for (const z of [-0.28, 0.28]) box(table, 0.07, 0.3, 0.07, DARK, x, 0.15, z);
  put(table, piece(new CylinderGeometry(0.1, 0.13, 0.04, 16), BRASS), at(0, 0.38, 0));
  put(table, piece(new CylinderGeometry(0.018, 0.024, 0.5, 8), BRASS), at(0, 0.62, 0));
  const beam = put(table, new Group(), at(0, 0.85, 0), at(0, 0, 0.16));
  put(
    beam,
    piece(new CylinderGeometry(0.014, 0.014, 0.6, 8), BRASS),
    at(0, 0, 0),
    at(0, 0, Math.PI / 2),
  );
  for (const s of [-1, 1]) {
    const pan = put(beam, new Group(), at(s * 0.29, 0, 0), at(0, 0, -0.16));
    put(pan, piece(new ConeGeometry(0.11, 0.2, 4, 1, true), BRASS), at(0, -0.1, 0));
    put(pan, piece(new CylinderGeometry(0.14, 0.09, 0.035, 18), BRASS), at(0, -0.21, 0));
    if (s < 0)
      for (let k = 0; k < 5; k++)
        put(
          pan,
          piece(new CylinderGeometry(0.04, 0.04, 0.014, 12), '#e0b040'),
          at(-0.04 + (k % 2) * 0.07, -0.18 + k * 0.012, (k % 3) * 0.03 - 0.03),
        );
  }
  put(table, new PointLight('#ffc070', 5, 4, 1.6), at(0.1, 1.2, 0.2));

  /* -- the stalls: the awning hangs off the back of the board, clear of whoever is under it -- */
  const ware = (kind: WorkKind): Object3D => {
    if (kind === 'weapon') {
      const sword = MELEE.longsword(true);
      sword.rotation.set(-0.35, 0, Math.PI / 2 - 0.35);
      sword.position.set(0.34, 0.14, 0);
      return sword;
    }
    const g = new Group();
    if (kind === 'armor') {
      const torso = new LatheGeometry(
        [
          [0.13, 0],
          [0.15, 0.08],
          [0.2, 0.26],
          [0.19, 0.36],
          [0.08, 0.42],
        ].map(([x, y]) => new Vector2(x, y)),
        24,
      );
      const mail = put(g, piece(torso, STEEL), at(0, 0.04, 0));
      mail.scale.z = 0.7;
      for (const s of [-1, 1])
        put(g, piece(new SphereGeometry(0.1, 14, 10), STEEL), at(s * 0.21, 0.38, 0)).scale.y = 0.7;
      return g;
    }
    put(g, piece(new SphereGeometry(0.17, 18, 12), '#5a2348'), at(0, 0.05, 0)).scale.y = 0.4;
    put(g, piece(new TorusGeometry(0.13, 0.026, 12, 28), '#e0b040', true), at(0, 0.24, 0));
    put(g, new Mesh(new OctahedronGeometry(0.06), glow('#7fe0ff')), at(0, 0.4, 0));
    return g;
  };
  const stalls = STALLS.map((square, k) => {
    const root = place(square, 1);
    for (const x of [-0.84, 0.84]) box(root, 0.06, 1.1, 0.06, DARK, x, 0.55, -0.62);
    // Striped, sloping to the front, with a scalloped edge.
    const awning = put(root, new Group(), at(0, 1.1, -0.86), at(0.42, 0, 0));
    for (let n = 0; n < 8; n++) {
      const c = n % 2 ? CANVAS : CLOTHS[k];
      box(awning, 0.225, 0.03, 0.8, c, -0.79 + n * 0.225, 0, 0);
      const hem = put(
        awning,
        piece(new CylinderGeometry(0.112, 0.112, 0.03, 14), c),
        at(-0.79 + n * 0.225, -0.02, 0.4),
        at(Math.PI / 2, 0, 0),
      );
      hem.castShadow = false;
    }
    box(root, 1.5, 0.3, 0.42, WOOD, 0, 0.15, 0.2);
    box(root, 1.56, 0.03, 0.5, CLOTHS[k], 0, 0.32, 0.2);
    box(root, 1.56, 0.16, 0.02, CLOTHS[k], 0, 0.25, 0.45);
    goblin(root, 'Goblin', -0.42, -0.28);
    const stand = put(root, new Group(), at(0.32, 0.34, 0.18));
    const models = { weapon: ware('weapon'), armor: ware('armor'), trinket: ware('trinket') };
    for (const m of Object.values(models)) stand.add(m);
    const lamp = put(
      root,
      new Mesh(new SphereGeometry(0.06, 12, 10), glow('#ffd98a')),
      at(0.32, 0.86, -0.4),
    );
    const light = put(root, new PointLight('#ffc980', 0, 3.6, 1.5), at(0.3, 1.1, 0.5));
    return { models, lamp, light };
  });

  /* -- the bell, and a candle for each time it has still to ring -- */
  const post = place(SPOTS.bell);
  box(post, 0.08, 1.25, 0.08, DARK, 0.3, 0.62, -0.3);
  box(post, 0.5, 0.07, 0.07, DARK, 0.1, 1.2, -0.3);
  const bell = new LatheGeometry(
    [
      [0.02, 0.3],
      [0.09, 0.27],
      [0.12, 0.12],
      [0.19, 0],
    ].map(([x, y]) => new Vector2(x, y)),
    22,
  );
  const cup = put(post, piece(bell, BRASS), at(-0.08, 0.84, -0.3));
  (cup.material as { side?: number }).side = DoubleSide;
  put(post, piece(new SphereGeometry(0.045, 10, 8), IRON), at(-0.08, 0.83, -0.3));
  const candles = Array.from({ length: BELLS }, (_, k) => {
    const [x, tall] = [-0.33 + k * 0.2, 0.26];
    put(post, piece(new CylinderGeometry(0.05, 0.055, tall, 12), '#e6dcc0'), at(x, tall / 2, 0.25));
    return put(
      post,
      new Mesh(new ConeGeometry(0.035, 0.13, 8), glow('#ffb347')),
      at(x, tall + 0.07, 0.25),
    );
  });
  const shine = put(post, new PointLight('#ffa850', 0, 3, 1.6), at(0, 0.6, 0.5));

  /* -- which way the rival is going -- */
  const prints = put(scene, new Group(), at(0, 0, 0));
  const ink = new MeshBasicMaterial({ color: '#e8553c' });
  const sole = new CircleGeometry(0.11, 16);

  for (const root of roots) root.traverse((o) => (o.userData.square = root.userData.square));

  return {
    show(v: MarketView) {
      const shown = v.wares.map((w) => (isOpen(v) && !w.gone ? w.kind : null));
      const trail = trailOf(v);
      stalls.forEach(({ models, lamp, light }, k) => {
        for (const [kind, m] of Object.entries(models)) m.visible = shown[k] === kind;
        lamp.visible = !!shown[k];
        light.intensity = shown[k] ? 5 : 0;
      });
      candles.forEach((c, k) => (c.visible = k < v.bells));
      shine.intensity = v.bells;
      prints.clear();
      const spot = (i: number) => [(i % W) + 0.5, Math.floor(i / W) + 0.5];
      trail.slice(1).forEach((to, k) => {
        const [[ax, az], [bx, bz]] = [spot(trail[k]), spot(to)];
        for (const [t, side] of [
          [0.35, 1],
          [0.75, -1],
        ]) {
          const print = put(
            prints,
            new Mesh(sole, ink),
            at(
              ax + (bx - ax) * t + (bz - az) * side * 0.13,
              0.015,
              az + (bz - az) * t - (bx - ax) * side * 0.13,
            ),
            at(-Math.PI / 2, 0, Math.atan2(-(bx - ax), -(bz - az))),
          );
          print.scale.set(0.62, 1.25, 1);
        }
      });
    },
    /** The square of the thing the pointer is on. */
    under(pointer: Raycaster): number | undefined {
      return pointer.intersectObjects(roots, true)[0]?.object.userData.square as number | undefined;
    },
  };
}
