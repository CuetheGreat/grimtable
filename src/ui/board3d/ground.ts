/**
 * The board's surface as geometry: one tile per square at its own height, and a cliff face
 * wherever a square stands above its neighbour. Around it, a rim of broken rock.
 *
 * @module ui/board3d/ground
 */

import { BufferGeometry, ExtrudeGeometry, Float32BufferAttribute, Path, Shape } from 'three';
import { chance } from './floor';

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
  const quad = (i: number, corners: number[][], cliff = false) => {
    const n = pos.length / 3;
    for (const [x, y, z] of corners) {
      pos.push(x, y, z);
      // A cliff's paint runs along its face and up it, in squares; one course is half a step.
      uv.push(cliff ? (x + z) / 2 : x / W, cliff ? y / LIFT : 1 - z / H);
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
      quad(
        i,
        [
          [ax, h, az],
          [ax, low, az],
          [bx, low, bz],
          [bx, h, bz],
        ],
        true,
      );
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

/** How far the rim reaches past the board, at most. */
export const RIM = 0.9;

/**
 * The rock the board is set in: a ragged outline round a `W` by `H` hole, `deep` down from the
 * surface and drawn in towards the bottom. Group 0 is its top, group 1 its sides.
 */
export function buildRim(W: number, H: number, deep: number): BufferGeometry {
  const outline = new Shape();
  const step = 0.55;
  const jut = (k: number, side: number) => 0.4 + chance(k, side, 5) * (RIM - 0.4);
  for (const [side, long] of [W, H, W, H].entries()) {
    const n = Math.round((long + 0.8) / step);
    for (let k = 0; k < n; k++) {
      const [along, out] = [-0.4 + (k / n) * (long + 0.8), jut(k, side)];
      const [x, z] = [
        [along, -out],
        [W + out, along],
        [W - along, H + out],
        [-out, H - along],
      ][side];
      if (k || side) outline.lineTo(x, z);
      else outline.moveTo(x, z);
    }
  }
  outline.closePath();
  const hole = new Path();
  for (const [x, z] of [
    [0, 0],
    [0, H],
    [W, H],
    [W, 0],
  ])
    if (x || z) hole.lineTo(x, z);
    else hole.moveTo(x, z);
  hole.closePath();
  outline.holes.push(hole);
  const g = new ExtrudeGeometry(outline, { depth: deep, bevelEnabled: false, steps: 2 });
  const [p, uv] = [g.getAttribute('position'), g.getAttribute('uv')];
  for (let v = 0; v < p.count; v++) {
    let [x, z] = [p.getX(v), p.getY(v)];
    const down = p.getZ(v) / deep;
    uv.setXY(v, (x + RIM) / (W + 2 * RIM), 1 - (z + RIM) / (H + 2 * RIM));
    const inside = x >= 0 && x <= W && z >= 0 && z <= H;
    if (!inside && down) {
      const [cx, cz] = [Math.max(0, Math.min(W, x)), Math.max(0, Math.min(H, z))];
      const keep = 1 - down * (0.35 + 0.5 * chance(Math.round(x * 9), Math.round(z * 9), down * 2));
      [x, z] = [cx + (x - cx) * keep, cz + (z - cz) * keep];
    }
    p.setXYZ(v, x, -down * deep, z);
  }
  g.computeVertexNormals();
  return g;
}
