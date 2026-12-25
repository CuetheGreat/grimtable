import { describe, expect, test } from 'vitest';
import { IcosahedronGeometry, Vector3 } from 'three';
import { faceNumber, restingTurn } from '../../src/ui/board3d/die';

describe('the d20', () => {
  test('comes to rest with the rolled number, and only that one, turned to the viewer', () => {
    const geometry = new IcosahedronGeometry(1);
    const pos = geometry.getAttribute('position');
    const towards = new Vector3(0.3, 1.2, 1).normalize();
    for (let natural = 1; natural <= 20; natural++) {
      const turn = restingTurn(geometry, natural, new Vector3(0, 1, 0), towards);
      const facing = Array.from({ length: 20 }, (_, k) =>
        [0, 1, 2]
          .reduce((c, v) => c.add(new Vector3().fromBufferAttribute(pos, k * 3 + v)), new Vector3())
          .normalize()
          .applyQuaternion(turn)
          .dot(towards),
      );
      const best = facing.indexOf(Math.max(...facing));
      expect(faceNumber(best)).toBe(natural);
      expect(facing[best]).toBeCloseTo(1, 5);
    }
  });
});
