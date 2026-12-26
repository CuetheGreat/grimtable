/**
 * The painted ground: flagstones of no particular shape, worn through to dirt in places, and the
 * dressed stone of the cliffs. It pays no heed to the grid; the board marks the squares over it.
 *
 * @module ui/board3d/floor
 */

import { Color } from 'three';

type Point = readonly [number, number];

/** Photographs of stone and dirt as an even grey, to be laid over any colour. */
export interface Grain {
  stone: CanvasImageSource;
  dirt: CanvasImageSource;
}

/**
 * Fill whatever path is current with a photograph's grain, `span` across and starting from `x, y`:
 * lighter where it is lighter, darker where it is darker, in the colour already there.
 */
export function roughen(
  g: CanvasRenderingContext2D,
  photo: CanvasImageSource,
  span: number,
  x: number,
  y: number,
  turn = 0,
): void {
  const pattern = g.createPattern(photo, 'repeat')!;
  const size = span / 512;
  pattern.setTransform(new DOMMatrix().translate(x, y).rotate(turn).scale(size));
  g.globalCompositeOperation = 'hard-light';
  g.globalAlpha = 0.62;
  g.fillStyle = pattern;
  g.fill();
  g.globalAlpha = 1;
  g.globalCompositeOperation = 'source-over';
}

export const mix = (a: string, b: string, t: number) =>
  `#${new Color(a).lerp(new Color(b), t).getHexString()}`;

/** Steady pseudo-random number in [0, 1) for a pair of whole numbers. */
export const chance = (a: number, b: number, k = 0) => {
  const s = Math.sin(a * 127.1 + b * 269.5 + k * 311.7) * 43758.5453;
  return s - Math.floor(s);
};
/** The same, but smooth between them: neighbouring places get neighbouring values. */
const drift = (x: number, y: number, k: number) => {
  const [i, j] = [Math.floor(x), Math.floor(y)];
  const [u, v] = [x - i, y - j].map((t) => t * t * (3 - 2 * t));
  const row = (n: number) => chance(i, n, k) * (1 - u) + chance(i + 1, n, k) * u;
  return row(j) * (1 - v) + row(j + 1) * v;
};

/** The middle of the stone that grew in cell `i, j`. */
const seed = (i: number, j: number): Point => [
  i + 0.5 + (chance(i, j, 1) - 0.5) * 0.9,
  j + 0.5 + (chance(i, j, 2) - 0.5) * 0.9,
];

/** Everything nearer to stone `i, j` than to any other. */
export function stoneAt(i: number, j: number): Point[] {
  const [x, y] = seed(i, j);
  let shape: Point[] = [
    [x - 2, y - 2],
    [x + 2, y - 2],
    [x + 2, y + 2],
    [x - 2, y + 2],
  ];
  for (let dj = -2; dj <= 2; dj++)
    for (let di = -2; di <= 2; di++) {
      if (!di && !dj) continue;
      const [a, b] = seed(i + di, j + dj);
      // How far a point is past the line half-way to the neighbour.
      const past = ([px, py]: Point) => (px - (x + a) / 2) * (a - x) + (py - (y + b) / 2) * (b - y);
      shape = shape.flatMap((p, k) => {
        const q = shape[(k + 1) % shape.length];
        const [s, t] = [past(p), past(q)];
        const cut: Point = [
          p[0] + ((q[0] - p[0]) * s) / (s - t),
          p[1] + ((q[1] - p[1]) * s) / (s - t),
        ];
        return s <= 0 ? (t > 0 ? [p, cut] : [p]) : t <= 0 ? [cut] : [];
      });
    }
  return shape;
}

/**
 * Paint ground `W` by `H` squares and `margin` more all round, `px` pixels to a square. The floor
 * goes on for ever; `from` is how far along it this room was built.
 */
export function paintGround(
  W: number,
  H: number,
  margin: number,
  px: number,
  color: (name: string) => string,
  from: number,
  grain: Grain,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = (W + 2 * margin) * px;
  canvas.height = (H + 2 * margin) * px;
  const g = canvas.getContext('2d')!;
  g.scale(px, px);
  g.translate(margin - from, margin);
  const stone = mix(color('slab-2'), '#8d8477', 0.62);
  const dirt = mix(color('slab'), '#5e4c39', 0.7);
  const moss = mix(color('verd'), '#59602f', 0.7);
  g.fillStyle = dirt;
  g.rect(from - margin, -margin, W + 2 * margin, H + 2 * margin);
  g.fill();
  roughen(g, grain.dirt, 4, from, 0);
  g.lineJoin = g.lineCap = 'round';
  const trace = (shape: Point[], dx = 0, dy = 0) => {
    const n = shape.length;
    const [cx, cy] = [0, 1].map((a) => shape.reduce((s, p) => s + p[a], 0) / n);
    g.beginPath();
    for (const [x, y] of shape) g.lineTo(cx + (x - cx) * 0.86 + dx, cy + (y - cy) * 0.86 + dy);
    g.closePath();
  };
  const dab = (x: number, y: number, r: number, fill: string) => {
    g.fillStyle = fill;
    g.beginPath();
    g.ellipse(x, y, r, r * 0.8, x + y, 0, 7);
    g.fill();
  };
  for (let j = Math.floor(-margin) - 1; j <= H + margin; j++)
    for (let i = Math.floor(from - margin) - 1; i <= from + W + margin; i++) {
      const shape = stoneAt(i, j);
      const [x, y] = seed(i, j);
      const worn = drift(x / 2.6, y / 2.6, 7);
      if (worn > 0.7) {
        for (let k = 0; k < 9; k++)
          dab(
            i + chance(i, j, k + 10),
            j + chance(i, j, k + 30),
            0.02 + 0.05 * chance(i, j, k + 50),
            mix(dirt, k % 3 ? stone : '#000000', 0.4),
          );
        continue;
      }
      const tone = mix(
        stone,
        chance(i, j, 3) > 0.5 ? color('edge') : '#d8cdb8',
        chance(i, j, 4) * 0.14,
      );
      g.lineWidth = 0.09;
      // The side away from the light first, then the face, then the lit edge.
      for (const [fill, dx, dy] of [
        [mix(dirt, '#000000', 0.55), 0.012, 0.03],
        [mix(tone, '#e6dcc6', 0.1), -0.005, -0.009],
        [tone, 0.006, 0.012],
      ] as const) {
        trace(shape, dx, dy);
        g.fillStyle = g.strokeStyle = fill;
        g.fill();
        g.stroke();
      }
      // Each stone was cut from somewhere else.
      roughen(
        g,
        grain.stone,
        2.6,
        chance(i, j, 40) * 9,
        chance(i, j, 41) * 9,
        chance(i, j, 42) * 360,
      );
      if (chance(i, j, 5) > 0.72) {
        g.strokeStyle = mix(tone, '#000000', 0.55);
        g.lineWidth = 0.013;
        g.beginPath();
        for (let k = 0; k < 9; k++)
          g.lineTo(x - 0.36 + 0.09 * k, y + (chance(i, j, k + 70) - 0.5) * 0.2);
        g.stroke();
      }
      if (drift(x / 3, y / 3, 11) > 0.6)
        for (const [k, [cx, cy]] of shape.entries())
          for (let n = 0; n < 12; n++)
            dab(
              cx + (chance(i + k, j, n + 90) - 0.5) * 0.34,
              cy + (chance(i + k, j, n + 105) - 0.5) * 0.34,
              0.01 + 0.03 * chance(i + k, j, n + 120),
              mix(moss, dirt, 0.6 * chance(i + k, j, n + 135)),
            );
    }
  return canvas;
}

/** Two courses of dressed stone, two squares long, that repeat along a cliff. */
export function paintCourses(color: (name: string) => string, grain: Grain): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const g = canvas.getContext('2d')!;
  g.fillStyle = mix(color('edge'), '#000000', 0.3);
  g.fillRect(0, 0, 256, 64);
  const stone = mix(color('line-lit'), '#8d8477', 0.65);
  for (const [row, cuts] of [
    [0, 44, 118, 168, 256],
    [-30, 26, 78, 150, 226, 282],
  ].entries())
    for (let k = 1; k < cuts.length; k++) {
      g.fillStyle = mix(
        stone,
        k % 2 ? '#000000' : '#e6dcc6',
        0.16 * chance(k % (cuts.length - 1), row),
      );
      g.beginPath();
      g.roundRect(cuts[k - 1] + 2, row * 32 + 2, cuts[k] - cuts[k - 1] - 4, 28, 6);
      g.fill();
      roughen(g, grain.stone, 150, k * 61, row * 97);
    }
  return canvas;
}
