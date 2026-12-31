/**
 * Fold a miniature's many small pieces into a few meshes. A dressed figure is well over a hundred
 * draw calls; a moving board redraws every frame, so each hinge becomes one mesh of cloth and
 * skin, one of metal, and one for whatever glows.
 *
 * @module ui/board3d/bake
 */

import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Matrix4,
  Mesh,
  type MeshStandardMaterial,
  type Object3D,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { discard } from '../inventory/figure';

/** Bakes everything under `node` up to the next named part, which keeps its own hinge. */
export function bake(node: Object3D): void {
  const buckets = new Map<string, { parts: BufferGeometry[]; material: MeshStandardMaterial }>();
  const hinges: Object3D[] = [];
  const spent: Object3D[] = [];
  node.updateMatrixWorld(true);
  const home = new Matrix4().copy(node.matrixWorld).invert();

  const visit = (o: Object3D) => {
    for (const child of o.children) {
      if (child.name) hinges.push(child);
      else {
        if (child instanceof Mesh) {
          const m = child.material as MeshStandardMaterial;
          const source = child.geometry as BufferGeometry;
          const g = source.index ? source.toNonIndexed() : source.clone();
          g.applyMatrix4(new Matrix4().multiplyMatrices(home, child.matrixWorld));
          for (const name of Object.keys(g.attributes))
            if (!['position', 'normal', 'color'].includes(name)) g.deleteAttribute(name);
          const n = g.attributes.position.count;
          const rgb = new Float32Array(n * 3);
          for (let i = 0; i < n; i++) m.color.toArray(rgb, i * 3);
          // A sculpt already has its colours; the rest take their material's.
          if (!m.vertexColors) g.setAttribute('color', new BufferAttribute(rgb, 3));
          const key = `${m.metalness}/${m.roughness}/${m.emissiveIntensity}/${Object.keys(m.defines!)}`;
          const bucket = buckets.get(key) ?? { parts: [], material: m.clone() };
          // A clone leaves these behind.
          bucket.material.onBeforeCompile = m.onBeforeCompile;
          bucket.material.defines = m.defines;
          bucket.parts.push(g);
          buckets.set(key, bucket);
        }
        visit(child);
      }
    }
  };
  visit(node);
  // Hinges first, while their ancestors still place them; then swap the pieces for the merged mesh.
  for (const h of hinges) {
    const place = new Matrix4().multiplyMatrices(home, h.matrixWorld);
    node.add(h);
    place.decompose(h.position, h.quaternion, h.scale);
    if (!(h instanceof Mesh)) bake(h);
  }
  spent.push(...node.children.filter((c) => !hinges.includes(c)));
  for (const s of spent) {
    node.remove(s);
    discard(s);
  }
  for (const { parts, material } of buckets.values()) {
    material.color.set('#ffffff');
    material.vertexColors = true;
    material.side = DoubleSide;
    const merged = mergeGeometries(parts);
    parts.forEach((p) => p.dispose());
    const mesh = new Mesh(merged, material);
    mesh.castShadow = mesh.receiveShadow = true;
    node.add(mesh);
  }
}
