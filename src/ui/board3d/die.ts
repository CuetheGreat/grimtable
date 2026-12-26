/**
 * A twenty-sided die that tumbles onto the board and stops with the rolled number to the viewer.
 * The roll is already decided: the throw is worked back from the face it has to end on.
 *
 * @module ui/board3d/die
 */

import {
  BackSide,
  CanvasTexture,
  Float32BufferAttribute,
  Group,
  IcosahedronGeometry,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Quaternion,
  SRGBColorSpace,
  Vector3,
  type Camera,
} from 'three';

const CELL = 128;
const [COLS, ROWS] = [5, 4];
const SIZE = 0.52;

/** The number on face `k`. */
export const faceNumber = (k: number) => k + 1;

/** Face `k`'s own directions: across its number, up its number, and straight out. */
function faceAxes(geometry: IcosahedronGeometry, k: number): [Vector3, Vector3, Vector3] {
  const pos = geometry.getAttribute('position');
  const [a, b, c] = [0, 1, 2].map((v) => new Vector3().fromBufferAttribute(pos, k * 3 + v));
  const centre = new Vector3().add(a).add(b).add(c).divideScalar(3);
  const up = a.clone().sub(centre).normalize();
  const out = centre.normalize();
  return [new Vector3().crossVectors(up, out), up, out];
}

/** The turn that brings `natural` to face along `towards`, upright. */
export function restingTurn(
  geometry: IcosahedronGeometry,
  natural: number,
  up: Vector3,
  towards: Vector3,
): Quaternion {
  const out = towards.clone().normalize();
  const right = new Vector3().crossVectors(up, out).normalize();
  const world = new Matrix4().makeBasis(right, new Vector3().crossVectors(out, right), out);
  const local = new Matrix4().makeBasis(...faceAxes(geometry, natural - 1));
  return new Quaternion().setFromRotationMatrix(world.multiply(local.transpose()));
}

export function buildDie(body: string, ink: string, font: string) {
  const sheet = document.createElement('canvas');
  sheet.width = COLS * CELL;
  sheet.height = ROWS * CELL;
  const g = sheet.getContext('2d')!;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const geometry = new IcosahedronGeometry(SIZE);
  const uv: number[] = [];
  const r = CELL * 0.49;
  for (let k = 0; k < 20; k++) {
    const [cx, cy] = [((k % COLS) + 0.5) * CELL, (Math.floor(k / COLS) + 0.5) * CELL];
    // Neighbouring faces differ a little, so the edges read without lighting.
    g.fillStyle = body;
    g.fillRect(cx - CELL / 2, cy - CELL / 2, CELL, CELL);
    g.globalAlpha = (k % 4) * 0.07;
    g.fillStyle = ink;
    g.fillRect(cx - CELL / 2, cy - CELL / 2, CELL, CELL);
    g.globalAlpha = 1;
    const corners = [0, 1, 2].map((v) => {
      const a = Math.PI / 2 + (v * 2 * Math.PI) / 3;
      return [cx + Math.cos(a) * r, cy - Math.sin(a) * r];
    });
    g.strokeStyle = ink;
    g.lineWidth = 5;
    g.beginPath();
    corners.forEach(([x, y]) => g.lineTo(x, y));
    g.closePath();
    g.stroke();
    const n = faceNumber(k);
    g.fillStyle = ink;
    g.font = `700 ${n > 9 ? 46 : 54}px ${font}`;
    g.fillText(String(n), cx, cy + 3);
    if (n === 6 || n === 9) g.fillRect(cx - 14, cy + 28, 28, 5);
    for (const [x, y] of corners) uv.push(x / sheet.width, 1 - y / sheet.height);
  }
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  const map = new CanvasTexture(sheet);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 4;
  const face = new MeshBasicMaterial({ map });
  const root = new Group();
  root.add(new Mesh(geometry, face));
  root.add(
    new Mesh(
      new IcosahedronGeometry(SIZE * 1.07),
      new MeshBasicMaterial({ color: ink, side: BackSide }),
    ),
  );

  const spin = new Quaternion();
  const axis = new Vector3(0.62, 0.28, -0.73).normalize();
  /** Put the die where it is at `t` (0 thrown, 1 at rest) on its way to `spot`. */
  const throwTo = (natural: number, spot: Vector3, camera: Camera) => {
    const up = new Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
    const side = new Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
    const rest = restingTurn(geometry, natural, up, camera.position.clone().sub(spot));
    const start = spot
      .clone()
      .addScaledVector(side, -3.4)
      .setY(spot.y + 2.2);
    return (t: number) => {
      const glide = 1 - (1 - t) ** 2;
      root.position.lerpVectors(start, spot, glide);
      // A drop, then two bounces, each lower than the last.
      const fall =
        t < 0.4 ? 1 - (t / 0.4) ** 2 : t < 0.75 ? hop(t, 0.4, 0.75) * 0.32 : hop(t, 0.75, 1) * 0.08;
      root.position.y = spot.y + fall * 2.2;
      root.quaternion.copy(spin.setFromAxisAngle(axis, (1 - t) ** 2 * 17)).multiply(rest);
    };
  };
  return { root, throwTo, dispose: () => map.dispose() };
}

const hop = (t: number, a: number, b: number) => Math.sin((Math.PI * (t - a)) / (b - a));
