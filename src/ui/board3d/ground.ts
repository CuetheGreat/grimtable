/**
 * The board's surface as geometry: one tile per square at its own height, and a cliff face
 * wherever a square stands above its neighbour.
 *
 * @module ui/board3d/ground
 */

import { BufferGeometry, Float32BufferAttribute } from 'three';

/** World units per 5-ft step. Less than true scale, so a ledge hides little of what is behind it. */
export const LIFT = 0.42;

/**
 * Tiles are material group 0 (textured by square), cliffs group 1. `owner[f >> 1]` is the square
 * that triangle `f` belongs to; a cliff belongs to the square on top of it.
 */
export function buildGround(
  W: number,
  H: number,
  heights: readonly number[],
): { geometry: BufferGeometry; owner: number[] } {
  const pos: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  const owner: number[] = [];
  const quad = (i: number, corners: number[][]) => {
    const n = pos.length / 3;
    for (const [x, y, z] of corners) {
      pos.push(x, y, z);
      uv.push(x / W, 1 - z / H);
    }
    index.push(n, n + 1, n + 2, n, n + 2, n + 3);
    owner.push(i);
  };
  const y = (i: number) => (heights[i] ?? 0) * LIFT;
  for (let i = 0; i < W * H; i++) {
    const [x, z, h] = [i % W, Math.floor(i / W), y(i)];
    quad(i, [
      [x, h, z],
      [x, h, z + 1],
      [x + 1, h, z + 1],
      [x + 1, h, z],
    ]);
  }
  const tiles = index.length;
  for (let i = 0; i < W * H; i++) {
    const [x, z, h] = [i % W, Math.floor(i / W), y(i)];
    // Each side as [neighbour, its two ends], ends ordered so the face looks outward.
    const sides: Array<[number | null, number[], number[]]> = [
      [z > 0 ? i - W : null, [x + 1, z], [x, z]],
      [z < H - 1 ? i + W : null, [x, z + 1], [x + 1, z + 1]],
      [x > 0 ? i - 1 : null, [x, z], [x, z + 1]],
      [x < W - 1 ? i + 1 : null, [x + 1, z + 1], [x + 1, z]],
    ];
    for (const [nb, [ax, az], [bx, bz]] of sides) {
      const low = nb == null ? 0 : y(nb); // off the board is the level rim
      if (low >= h) continue;
      quad(i, [
        [ax, h, az],
        [ax, low, az],
        [bx, low, bz],
        [bx, h, bz],
      ]);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(pos, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  geometry.addGroup(0, tiles, 0);
  geometry.addGroup(tiles, index.length - tiles, 1);
  geometry.computeVertexNormals();
  return { geometry, owner };
}
