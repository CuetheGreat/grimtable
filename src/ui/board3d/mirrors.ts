/**
 * The Hall of Mirrors on the 3D board: standing glass that turns, the lamp, the eye, and the light
 * between them.
 *
 * @module ui/board3d/mirrors
 */

import {
  AdditiveBlending,
  BoxGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  SphereGeometry,
  type Raycaster,
  type Scene,
} from 'three';
import type { Lean, MirrorView, Point } from '../../game/rooms/mirrorHall';
import { at, discard, paint, piece, put } from '../inventory/figure';

const TALL = 0.62;
/** How high the light runs: across the middle of the glass. */
const BEAM = 0.36;
const turnOf = (l: Lean) => (l === '/' ? Math.PI / 4 : -Math.PI / 4);
/** The frame says what is known of the glass. */
const FRAME: Record<MirrorView['state'], string> = {
  unsure: 'ash',
  true: 'verd-lit',
  false: 'oxblood-lit',
};

type Track = (wait: number, ms: number, run: (t: number) => void, end?: () => void) => void;

export function makeMirrors(
  scene: Scene,
  W: number,
  hall: { lamp: number; eye: number },
  color: (name: string) => string,
  track: Track,
) {
  const glow = (name: string, opacity: number) =>
    new MeshBasicMaterial({
      color: color(name),
      transparent: true,
      opacity,
      blending: AdditiveBlending,
      depthWrite: false,
    });
  const standing = new Map<number, { root: Group; view: MirrorView }>();
  const orb = (x: number, row: number) => {
    put(scene, piece(new BoxGeometry(0.3, 0.9, 0.7), color('line-lit')), at(x, 0.2, row + 0.5));
    const ball = new Mesh(new SphereGeometry(0.2, 18, 14), new MeshBasicMaterial());
    return put(scene, ball, at(x + (x < 1 ? 0.12 : -0.12), BEAM, row + 0.5));
  };
  orb(-0.12, hall.lamp).material.color.set(color('brass-lit'));
  const eye = orb(W + 0.12, hall.eye);

  const build = (m: MirrorView) => {
    const root = new Group();
    put(root, piece(new BoxGeometry(0.98, TALL, 0.09), color(FRAME[m.state])), at(0, TALL / 2, 0));
    const glass = paint(m.state === 'unsure' ? '#8b9aa0' : '#dcecf0');
    [glass.metalness, glass.roughness] = [0.6, 0.2];
    put(root, new Mesh(new BoxGeometry(0.84, TALL - 0.14, 0.12), glass), at(0, TALL / 2, 0));
    root.traverse((o) => (o.userData.square = m.square));
    root.rotation.y = turnOf(m.lean);
    return put(scene, root, at((m.square % W) + 0.5, 0, Math.floor(m.square / W) + 0.5));
  };

  /** A run of light along `line`; `grow` draws it out from the lamp. */
  const ray = (line: Point[], name: string, width: number, opacity: number, gap: number) => {
    const root = new Group();
    const parts: Array<(t: number) => void> = [];
    const lengths = line.slice(1).map(([x, y], k) => Math.hypot(x - line[k][0], y - line[k][1]));
    const total = lengths.reduce((a, b) => a + b, 0);
    let run = 0;
    lengths.forEach((long, k) => {
      const [[ax, ay], [bx, by]] = [line[k], line[k + 1]];
      const start = run;
      run += long;
      const pieces = gap ? Math.max(1, Math.round(long / gap)) : 1;
      for (let n = 0; n < pieces; n++) {
        const bar = new Mesh(new BoxGeometry(1, width, width), glow(name, opacity));
        bar.rotation.y = -Math.atan2(by - ay, bx - ax);
        root.add(bar);
        const [from, to] = [n / pieces, (n + (gap ? 0.5 : 1)) / pieces];
        parts.push((t) => {
          const seen = Math.min(to, Math.max(0, (t * total - start) / long));
          bar.visible = seen > from;
          bar.scale.x = Math.max(0.001, (seen - from) * long);
          const mid = (from + Math.max(from, seen)) / 2;
          bar.position.set(ax + (bx - ax) * mid, BEAM, ay + (by - ay) * mid);
        });
      }
    });
    scene.add(root);
    return { root, grow: (t: number) => parts.forEach((p) => p(t)) };
  };
  const clear = (r: { root: Group } | undefined) => {
    if (!r) return;
    scene.remove(r.root);
    discard(r.root);
  };

  let beams: Array<ReturnType<typeof ray>> = [];
  let ghost: ReturnType<typeof ray> | undefined;
  let [drawn, dreamt] = ['', ''];

  return {
    show(
      marks: {
        mirrors?: MirrorView[];
        light?: { line: Point[]; open: boolean };
        ghost?: Point[];
      },
      lively: boolean,
    ) {
      const { mirrors = [], light } = marks;
      const here = new Set(mirrors.map((m) => m.square));
      for (const [i, s] of standing) {
        if (here.has(i)) continue;
        standing.delete(i);
        const gone = () => clear(s);
        if (lively) track(0, 220, (t) => s.root.scale.set(1 + t * 0.3, 1 - t * 0.98, 1 + t), gone);
        else gone();
      }
      for (const m of mirrors) {
        const was = standing.get(m.square);
        if (was && was.view.state === m.state && was.view.lean === m.lean) continue;
        const from = was ? was.root.rotation.y : turnOf(m.lean);
        const root = was && was.view.state === m.state ? was.root : build(m);
        if (was && root !== was.root) clear(was);
        standing.set(m.square, { root, view: m });
        // Another change may have replaced it before this turn is through.
        const turn = (t: number) => (root.rotation.y = from + (turnOf(m.lean) - from) * t);
        if (lively && was) track(0, 200, (t) => turn(t * (2 - t)));
        else turn(1);
      }
      const key = JSON.stringify(light);
      if (light && key !== drawn) {
        drawn = key;
        beams.forEach(clear);
        const name = light.open ? 'verd-lit' : 'brass-lit';
        beams = [ray(light.line, name, 0.07, 0.95, 0), ray(light.line, name, 0.2, 0.3, 0)];
        const grow = beams.map((b) => b.grow);
        const all = (t: number) => grow.forEach((g) => g(t));
        const lit = () => eye.material.color.set(color(light.open ? 'verd-lit' : 'line'));
        if (lively) {
          all(0);
          track(60, 420, all, lit);
        } else {
          all(1);
          lit();
        }
      }
      const dream = JSON.stringify(marks.ghost ?? null);
      if (dream !== dreamt) {
        dreamt = dream;
        clear(ghost);
        ghost = marks.ghost && ray(marks.ghost, 'bone', 0.05, 0.75, 0.25);
        ghost?.grow(1);
      }
    },
    /** The square of the mirror the pointer is on. */
    under(pointer: Raycaster): number | undefined {
      const hit = pointer.intersectObjects(
        [...standing.values()].map((s) => s.root),
        true,
      )[0];
      return hit?.object.userData.square as number | undefined;
    },
  };
}
