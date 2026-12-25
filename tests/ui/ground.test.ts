import { expect, test } from 'vitest';
import { Mesh, MeshBasicMaterial } from 'three';
import { discard } from '../../src/ui/inventory/figure';
import { buildGround, LIFT } from '../../src/ui/board3d/ground';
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
