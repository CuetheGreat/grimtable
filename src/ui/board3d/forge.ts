/**
 * A smithy on the 3D board: a furnace with its bellows, an anvil with the work glowing on it, and
 * the party's Emberstone in a heap for the imp to find.
 *
 * @module ui/board3d/forge
 */

import {
  BoxGeometry,
  ConeGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  OctahedronGeometry,
  PointLight,
  type Raycaster,
  type Scene,
} from 'three';
import { PLACES, isMaster, type ForgeBoardView } from '../../game/rooms/forge';
import { at, piece, put } from '../inventory/figure';

const IRON = '#3c3f42';
const WOOD = '#6b4526';
const BRICK = '#7a4a3a';
/** The metal cold, red, yellow and white. */
const GLOW = ['#55585b', '#b3261a', '#ffb52e', '#fff6dc'];

export function makeForge(scene: Scene, W: number) {
  const roots: Group[] = [];
  const place = (square: number) => {
    const root = put(scene, new Group(), at((square % W) + 0.5, 0, Math.floor(square / W) + 0.5));
    root.userData.square = square;
    roots.push(root);
    return root;
  };

  /* -- the anvil, on its block, and the work -- */
  const anvil = place(PLACES.anvil);
  put(anvil, piece(new CylinderGeometry(0.24, 0.27, 0.26, 12), WOOD), at(0, 0.13, 0));
  put(anvil, piece(new BoxGeometry(0.2, 0.14, 0.18), IRON), at(0, 0.32, 0));
  put(anvil, piece(new BoxGeometry(0.5, 0.1, 0.24), IRON), at(0.02, 0.43, 0));
  put(
    anvil,
    piece(new ConeGeometry(0.1, 0.26, 10), IRON),
    at(-0.34, 0.43, 0),
    at(0, 0, Math.PI / 2),
  );
  const metal = new MeshStandardMaterial({ emissiveIntensity: 1 });
  const work = put(anvil, new Mesh(new BoxGeometry(1, 0.06, 0.11), metal), at(0, 0.51, 0));
  const shine = put(anvil, new PointLight(GLOW[2], 0, 4, 1.6), at(0, 0.8, 0));

  /* -- the furnace, and the bellows that feed it -- */
  const bellows = place(PLACES.bellows);
  put(bellows, piece(new BoxGeometry(0.9, 0.75, 0.6), BRICK), at(0, 0.37, -0.85));
  put(bellows, piece(new BoxGeometry(0.42, 0.7, 0.4), BRICK), at(0, 1.05, -0.9));
  const coals = new MeshBasicMaterial();
  put(bellows, new Mesh(new BoxGeometry(0.46, 0.3, 0.04), coals), at(0, 0.32, -0.54));
  const fire = put(bellows, new PointLight('#ff8a3a', 0, 9, 1.5), at(0, 0.6, -0.1));
  put(bellows, piece(new BoxGeometry(0.4, 0.05, 0.5), WOOD), at(0, 0.12, 0.08));
  put(
    bellows,
    piece(new BoxGeometry(0.34, 0.14, 0.42), '#8a5a3a'),
    at(0, 0.2, 0.08),
    at(0.12, 0, 0),
  );
  put(bellows, piece(new BoxGeometry(0.4, 0.05, 0.62), WOOD), at(0, 0.3, 0.12), at(0.22, 0, 0));
  put(
    bellows,
    piece(new CylinderGeometry(0.03, 0.05, 0.3, 8), IRON),
    at(0, 0.16, -0.3),
    at(Math.PI / 2, 0, 0),
  );

  /* -- the Emberstone: ten show, however many there are -- */
  const heap = place(PLACES.stones);
  const ember = new MeshStandardMaterial({
    color: '#ff7a2a',
    emissive: '#c23a08',
    emissiveIntensity: 0.9,
  });
  const stones = Array.from({ length: 10 }, (_, k) => {
    const [ring, r] = k < 6 ? [k / 6, 0.2] : k < 9 ? [(k - 6) / 3 + 0.1, 0.1] : [0, 0];
    return put(
      heap,
      new Mesh(new OctahedronGeometry(0.09), ember),
      at(
        Math.cos(ring * 6.283) * r,
        0.08 + (k < 6 ? 0 : k < 9 ? 0.12 : 0.24),
        Math.sin(ring * 6.283) * r,
      ),
      at(k, k * 2, 0),
    );
  });

  for (const root of roots) root.traverse((o) => (o.userData.square = root.userData.square));

  return {
    show(v: ForgeBoardView) {
      work.visible = !!v.work;
      metal.color.set(GLOW[v.heat]);
      metal.emissive.set(v.heat ? GLOW[v.heat] : '#000000');
      // It draws out as it is worked, and a masterwork is longest.
      work.scale.set(0.24 + 0.08 * v.shape + (isMaster(v) ? 0.06 : 0), 1, 1.3 - 0.1 * v.shape);
      shine.color.set(GLOW[v.heat]);
      shine.intensity = v.work ? 1.5 * v.heat : 0;
      coals.color.set(v.heat > 1 ? '#ffb347' : '#e0561a');
      fire.intensity = 7 + 4 * v.heat;
      stones.forEach((s, k) => (s.visible = k < v.stones));
    },
    /** The square of the thing the pointer is on. */
    under(pointer: Raycaster): number | undefined {
      return pointer.intersectObjects(roots, true)[0]?.object.userData.square as number | undefined;
    },
  };
}
