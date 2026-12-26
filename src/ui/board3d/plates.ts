/**
 * The Pressure Floor's plates: slabs that sink under a boot, throw up spikes, or drop into the
 * dark. Their tops carry the same painted sheet as the rest of the board.
 *
 * @module ui/board3d/plates
 */

import {
  BoxGeometry,
  ConeGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  type Scene,
  type Texture,
} from 'three';
import type { PlateState } from '../../game/rooms/pressureFloor';
import { at, paint, piece, put } from '../inventory/figure';

const THICK = 0.18;
/** How high a plate's top stands. Boots rest at `TREAD`, so nobody sinks into a pressed plate. */
export const TREAD = 0.05;
const TOP: Record<PlateState, number> = {
  hidden: 0.15,
  safe: 0.15,
  trap: 0.15,
  open: TREAD,
  held: TREAD,
  sprung: TREAD,
  broken: -1.4,
};

type Track = (wait: number, ms: number, run: (t: number) => void) => void;

export function makePlates(
  scene: Scene,
  sheet: Texture,
  W: number,
  H: number,
  side: string,
  track: Track,
) {
  const slabs = new Map<number, { mesh: Mesh; state: PlateState }>();

  const slab = (i: number) => {
    const [x, y] = [i % W, Math.floor(i / W)];
    const box = new BoxGeometry(0.94, THICK, 0.94);
    const uv = box.getAttribute('uv');
    for (let v = 8; v < 12; v++) uv.setXY(v, (x + uv.getX(v)) / W, 1 - (y + 1 - uv.getY(v)) / H); // the top face
    const wall = paint(side);
    const top = new MeshBasicMaterial({ map: sheet });
    const mesh = new Mesh(box, [wall, wall, top, wall, wall, wall]);
    return put(scene, mesh, at(x + 0.5, 0, y + 0.5));
  };
  const spikes = (i: number) => {
    const set = new Group();
    for (let k = 0; k < 9; k++)
      put(
        set,
        piece(new ConeGeometry(0.06, 0.55, 5), '#aeb6ad'),
        at(((k % 3) - 1) * 0.27, 0.27, (Math.floor(k / 3) - 1) * 0.27),
      );
    return put(scene, set, at((i % W) + 0.5, TREAD, Math.floor(i / W) + 0.5));
  };

  /** Bring every plate to its state, taking a moment over each change when `lively`. */
  return (states: PlateState[], lively: boolean) => {
    states.forEach((state, i) => {
      let s = slabs.get(i);
      const fresh = !s;
      if (!s) {
        if (state === 'open') return; // the ledges are plain ground
        slabs.set(i, (s = { mesh: slab(i), state }));
      } else if (s.state === state) return;
      const { mesh } = s;
      const from = TOP[s.state];
      s.state = state;
      const set = (t: number) => {
        const fall = state === 'broken';
        mesh.position.y = from + (TOP[state] - from) * (fall ? t * t : t) - THICK / 2;
        mesh.rotation.set(fall ? t * 0.7 : 0, 0, fall ? t * 0.4 : 0);
        mesh.visible = !(fall && t === 1);
      };
      const points = state === 'sprung' ? spikes(i) : null;
      const rise = (t: number) => points?.scale.setY(Math.max(0.01, 1 - (1 - t) ** 4));
      if (fresh || !lively) {
        set(1);
        rise(1);
        return;
      }
      rise(0);
      track(state === 'broken' ? 120 : 0, state === 'broken' ? 460 : 130, set);
      if (points) track(0, 150, rise);
    });
  };
}
