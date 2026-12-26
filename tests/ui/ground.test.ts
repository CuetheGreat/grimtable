import { expect, test } from 'vitest';
import { Mesh, MeshBasicMaterial } from 'three';
import { discard } from '../../src/ui/inventory/figure';
import { stoneAt } from '../../src/ui/board3d/floor';
import { buildGround, buildRim, LIFT, RIM } from '../../src/ui/board3d/ground';
import { heightLabel, reliefAt } from '../../src/ui/screens/RunScreen';

test('a flat board is one tile per square; a raised square adds a face per open side', () => {
  expect(buildGround(3, 3, []).owner).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  const { geometry, owner } = buildGround(3, 3, [0, 0, 0, 0, 2, 0, 0, 0, 0]);
  expect(owner.slice(9)).toEqual([4, 4, 4, 4]);
  geometry.computeBoundingBox();
  expect(geometry.boundingBox!.max.y).toBeCloseTo(2 * LIFT);
});

test('a pit is walled by the squares around it, and cliffs face outward', () => {
  const { geometry, owner } = buildGround(3, 1, [0, -2, 0]);
  expect(owner.slice(3)).toEqual([0, 2]);
  const n = geometry.getAttribute('normal');
  expect(n.getX(3 * 4)).toBeCloseTo(1); // the left square's face looks right, into the pit
  expect(n.getX(4 * 4)).toBeCloseTo(-1);
  expect(n.getY(0)).toBeCloseTo(1);
});

test('the flat board names each height once and rules a line along every drop', () => {
  const h = [0, 2, 2, 0, 2, 2, 0, 0, -2];
  const marks = h.map((_, i) => reliefAt(h, 3, i)!);
  expect(marks.map((m) => m.label)).toEqual([
    null,
    '+10',
    null,
    null,
    null,
    null,
    null,
    null,
    '−10',
  ]);
  expect(marks[1].background.match(/no-repeat/g)).toHaveLength(1); // drops only to its left
  expect(reliefAt(undefined, 3, 0)).toBeNull();
  expect([heightLabel(2), heightLabel(-1), heightLabel(0)]).toEqual(['10 ft up', '5 ft down', '']);
});

test('a mesh with several materials can be thrown away', () => {
  const materials = [new MeshBasicMaterial(), new MeshBasicMaterial()];
  let gone = 0;
  for (const m of materials) m.addEventListener('dispose', () => gone++);
  discard(new Mesh(buildGround(1, 1, []).geometry, materials));
  expect(gone).toBe(2);
});

test('the rim faces up, never covers a square, and stays inside its painted margin', () => {
  const [W, H] = [7, 5];
  const g = buildRim(W, H, 0.7);
  const [p, n] = [g.getAttribute('position'), g.getAttribute('normal')];
  let tops = 0;
  for (let v = 0; v < p.count; v += 3) {
    const mid = (get: (k: number) => number) => (get(v) + get(v + 1) + get(v + 2)) / 3;
    const [x, y, z] = [mid((k) => p.getX(k)), mid((k) => p.getY(k)), mid((k) => p.getZ(k))];
    if (Math.abs(y) > 1e-6) continue;
    tops++;
    expect(n.getY(v)).toBeCloseTo(1);
    expect(x > 0 && x < W && z > 0 && z < H).toBe(false);
  }
  expect(tops).toBeGreaterThan(20);
  g.computeBoundingBox();
  const { min, max } = g.boundingBox!;
  expect(Math.min(min.x, min.z)).toBeGreaterThanOrEqual(-RIM);
  expect(max.x).toBeLessThanOrEqual(W + RIM);
  expect(max.z).toBeLessThanOrEqual(H + RIM);
});

test('flagstones fit together: they cover the floor once over', () => {
  const area = (shape: ReturnType<typeof stoneAt>) =>
    Math.abs(
      shape.reduce((sum, [x, y], k) => {
        const [a, b] = shape[(k + 1) % shape.length];
        return sum + x * b - a * y;
      }, 0),
    ) / 2;
  let total = 0;
  for (let j = 0; j < 30; j++) for (let i = 0; i < 30; i++) total += area(stoneAt(i, j));
  expect(total / 900).toBeGreaterThan(0.96);
  expect(total / 900).toBeLessThan(1.04);
});
