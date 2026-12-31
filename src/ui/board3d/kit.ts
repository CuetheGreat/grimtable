/**
 * The dungeon's scenery: rock, masonry and wreckage from the KayKit dungeon pack (CC0, see
 * `dungeon.LICENSE.txt`), weathered and lit like everything else on the board.
 *
 * @module ui/board3d/kit
 */

import {
  ImageLoader,
  Matrix4,
  Mesh,
  type BufferGeometry,
  type MeshStandardMaterial,
  type Texture,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { paint } from '../inventory/figure';
import dirt from './dirt.jpg';
import beasts from './beasts.glb?url';
import dragon from './dragon.glb?url';
import file from './dungeon.glb?url';
import fire from './fire.webp';
import type { Grain } from './floor';
import { readSculpts } from './sculpts';
import stone from './stone.jpg';

export interface Kit {
  /** A ball of fire from first to last, frame by frame: flame on the left, soot on the right. */
  fire: CanvasImageSource & TexImageSource;
  /** What stone and dirt look like close to. */
  grain: Grain;
  /**
   * A model standing on the ground: `wide` across its longer side, `tall` high, turned by `turn`.
   * Sized in the geometry rather than by scale, so the wear is as fine on all of them.
   */
  model: (name: string, color: string, wide: number, tall: number, turn?: number) => Mesh;
}

let loading: Promise<Kit> | null = null;

/** Fetched once, whichever board asks first. */
export function loadKit(): Promise<Kit> {
  loading ??= read().catch((e: unknown) => {
    loading = null; // the next board may have better luck
    throw e;
  });
  return loading;
}

async function read(): Promise<Kit> {
  const photo = (src: string) => new ImageLoader().loadAsync(src);
  const [{ scene }, rock, earth, blaze] = await Promise.all([
    new GLTFLoader().loadAsync(file),
    photo(stone),
    photo(dirt),
    photo(fire),
    ...[dragon, beasts].map((src) =>
      fetch(src)
        .then((r) => r.arrayBuffer())
        .then(readSculpts),
    ),
  ]);
  const parts = new Map<string, BufferGeometry>();
  let skin: Texture | null = null;
  scene.updateMatrixWorld(true);
  for (const o of scene.children) {
    if (!(o instanceof Mesh)) continue;
    const g = (o.geometry as BufferGeometry).applyMatrix4(o.matrixWorld);
    g.computeBoundingBox();
    parts.set(o.name, g);
    skin ??= (o.material as MeshStandardMaterial).map;
  }
  return {
    fire: blaze,
    grain: { stone: rock, dirt: earth },
    model(name, color, wide, tall, turn = 0) {
      const from = parts.get(name);
      if (!from) throw new Error(`no such scenery: ${name}`);
      const { min, max } = from.boundingBox!;
      const across = wide / Math.max(max.x - min.x, max.z - min.z);
      const g = from
        .clone()
        .translate(-(min.x + max.x) / 2, -min.y, -(min.z + max.z) / 2)
        .scale(across, tall / (max.y - min.y), across)
        .applyMatrix4(new Matrix4().makeRotationY(turn));
      const material = paint(color);
      material.map = skin;
      const mesh = new Mesh(g, material);
      mesh.castShadow = mesh.receiveShadow = true;
      return mesh;
    },
  };
}
