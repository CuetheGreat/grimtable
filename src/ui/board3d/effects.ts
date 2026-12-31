/**
 * What damage looks like on the board: each type has its own colour, shape and way of moving, so
 * fire licks upward, cold shatters outward, thunder rolls out in rings. Every effect is one
 * instanced mesh on a timed track, and cleans up after itself.
 *
 * @module ui/board3d/effects
 */

import {
  BoxGeometry,
  Color,
  ConeGeometry,
  CustomBlending,
  CylinderGeometry,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  OctahedronGeometry,
  OneFactor,
  OneMinusSrcAlphaFactor,
  PlaneGeometry,
  PointLight,
  ShaderMaterial,
  SphereGeometry,
  Texture,
  TorusGeometry,
  Vector3,
  type BufferGeometry,
  type Scene,
} from 'three';

type Motion = 'rise' | 'burst' | 'implode' | 'ring';
interface Style {
  colors: string[];
  shape: BufferGeometry;
  motion: Motion;
  /** Pieces per square or per hit. */
  count: number;
  size: number;
}

const FLAME = new ConeGeometry(0.5, 1.5, 5);
const SHARD = new OctahedronGeometry(0.5).scale(0.55, 1.5, 0.55);
const DROP = new SphereGeometry(0.5, 8, 6);
const CHIP = new BoxGeometry(0.5, 0.5, 0.5);
const RING = new TorusGeometry(0.5, 0.05, 6, 28).rotateX(Math.PI / 2);
const RAY = new CylinderGeometry(1, 1, 1, 6);

const PLAIN: Style = {
  colors: ['#fff6dc', '#d8cfb8'],
  shape: CHIP,
  motion: 'burst',
  count: 6,
  size: 0.1,
};
const STYLES: Record<string, Style> = {
  fire: {
    colors: ['#ff7a1f', '#ffd25a', '#e0401a'],
    shape: FLAME,
    motion: 'rise',
    count: 5,
    size: 0.3,
  },
  cold: {
    colors: ['#e6f8ff', '#8fcdf2', '#ffffff'],
    shape: SHARD,
    motion: 'burst',
    count: 8,
    size: 0.36,
  },
  lightning: {
    colors: ['#ffffff', '#9fd0ff', '#ffe98a'],
    shape: SHARD,
    motion: 'burst',
    count: 5,
    size: 0.16,
  },
  thunder: { colors: ['#dfe4ff', '#8f9be0'], shape: RING, motion: 'ring', count: 3, size: 1.5 },
  acid: { colors: ['#c4ee3f', '#7fb02a'], shape: DROP, motion: 'burst', count: 6, size: 0.16 },
  poison: { colors: ['#9fcf6a', '#5f8a3e'], shape: DROP, motion: 'rise', count: 4, size: 0.34 },
  necrotic: {
    colors: ['#7d52ab', '#33204a', '#b48be0'],
    shape: DROP,
    motion: 'implode',
    count: 8,
    size: 0.23,
  },
  radiant: { colors: ['#fff3c0', '#ffd24a'], shape: SHARD, motion: 'rise', count: 6, size: 0.17 },
  psychic: { colors: ['#f08fdc', '#a64fb8'], shape: RING, motion: 'ring', count: 3, size: 1 },
  force: {
    colors: ['#c9b3ff', '#7f6ae0', '#ffffff'],
    shape: SHARD,
    motion: 'burst',
    count: 6,
    size: 0.2,
  },
  heal: { colors: ['#b4f7cd', '#5fd08f'], shape: SHARD, motion: 'rise', count: 10, size: 0.24 },
  arcane: { colors: ['#c79aff', '#8a5ad0'], shape: RING, motion: 'ring', count: 2, size: 1 },
};
const PHYSICAL = new Set(['slashing', 'piercing', 'bludgeoning', 'damage']);

/** Breath that billows: the edge of the flame, its body, its heart, and what it leaves in the air. */
// Overlapping puffs add up to about 1.3x these inks: only fire is pale enough to burn out to white.
const BREATHS: Record<string, [string, string, string, string]> = {
  fire: ['#b3200a', '#ff7a1c', '#fff0b0', '#1c1613'],
  cold: ['#12356b', '#2f6ea8', '#86bfe2', '#6f93b0'],
  acid: ['#2a4d08', '#6fa61c', '#c4dc6a', '#35411c'],
  poison: ['#2a441a', '#5a8038', '#a9bd78', '#47562f'],
};
export const billows = (type?: string): boolean => !!type && type.toLowerCase() in BREATHS;

const PUFF_VERTEX = `
  attribute vec3 aim;
  attribute vec4 when; // born, lasts, how big, which way up
  uniform float now;
  uniform vec3 mouth;
  varying vec2 at;
  varying float age;
  void main() {
    age = (now - when.x) / when.y;
    float gone = 1.0 - pow(1.0 - clamp(age, 0.0, 1.0), 2.2);
    vec3 p = mix(mouth, aim, when.w >= 0.0 ? gone : 1.0);
    p.y += 0.35 * age * age;
    float size = age <= 0.0 || age >= 1.0 ? 0.0 : when.z * (when.w >= 0.0 ? 0.22 + 0.78 * gone : 0.6 + 0.4 * gone);
    float c = cos(when.w), s = sin(when.w);
    vec4 seen = viewMatrix * vec4(p, 1.0);
    seen.xy += mat2(c, s, -s, c) * position.xy * size;
    at = uv;
    gl_Position = projectionMatrix * seen;
  }`;
const PUFF_FRAGMENT = `
  uniform sampler2D sheet;
  uniform vec3 inks[4];
  varying vec2 at;
  varying float age;
  vec2 frame(float n) {
    vec2 cell = vec2(mod(n, 6.0), 5.0 - floor(n / 6.0));
    vec2 uv = (cell + clamp(at, 0.01, 0.99)) / 6.0;
    return vec2(texture2D(sheet, vec2(uv.x * 0.5, uv.y)).g, texture2D(sheet, vec2(uv.x * 0.5 + 0.5, uv.y)).g);
  }
  void main() {
    float n = clamp(age, 0.0, 1.0) * 34.0;
    vec2 seen = mix(frame(floor(n)), frame(floor(n) + 1.0), fract(n));
    float edge = smoothstep(0.5, 0.18, length(at - 0.5)); // never a square corner
    float cool = 1.0 - 0.75 * smoothstep(0.1, 0.85, age);
    float heat = pow(seen.x, 1.8) * edge * cool;
    float soot = clamp((seen.y - 0.2) * 1.7, 0.0, 1.0) * edge * smoothstep(0.25, 0.6, age) * (1.0 - smoothstep(0.7, 1.0, age));
    vec3 glow = mix(inks[0], inks[1], smoothstep(0.05, 0.4, heat));
    glow = mix(glow, inks[2], smoothstep(0.5, 0.9, heat));
    float flame = smoothstep(0.0, 0.7, heat);
    // Flame mostly adds its light, so it is hottest where it is thickest; soot only gets in the way.
    gl_FragColor = vec4(glow * flame * 0.4 + inks[3] * soot * 0.85, flame * 0.3 + soot * 0.85 * (1.0 - flame));
    #include <colorspace_fragment>
  }`;

/** `arcane` stands for magic with no damage type: charms, holds, curses. */
export const styleOf = (type?: string): Style =>
  !type ? STYLES.arcane : (STYLES[type.toLowerCase()] ?? PLAIN);
export const isPhysical = (type?: string): boolean => !!type && PHYSICAL.has(type.toLowerCase());

/** Runs `run(0..1)` over `ms` after `wait`, then `end`. */
export type Tracker = (
  wait: number,
  ms: number,
  run: (t: number) => void,
  end?: () => void,
) => void;

export function makeEffects(scene: Scene, track: Tracker, fire: TexImageSource) {
  const sheet = new Texture(fire);
  sheet.needsUpdate = true;
  // One light, always there: adding lights mid-fight would recompile every material.
  const glow = new PointLight('#ffffff', 0, 9, 1.6);
  scene.add(glow);
  const dummy = new Object3D();

  const flash = (at: Vector3, type: string | undefined, wait: number, power: number) => {
    const color = new Color(styleOf(type).colors[0]);
    track(wait, 380, (t) => {
      glow.color.copy(color);
      glow.position.set(at.x, at.y + 1.1, at.z);
      glow.intensity = power * (1 - t) * (1 - t);
    });
  };

  const show = (mesh: Mesh, wait: number, ms: number, run: (t: number) => void) => {
    mesh.visible = false;
    mesh.frustumCulled = false;
    scene.add(mesh);
    track(
      wait,
      ms,
      (t) => {
        mesh.visible = t < 1;
        run(t);
      },
      () => {
        scene.remove(mesh);
        (mesh.material as MeshBasicMaterial).dispose();
        if (mesh instanceof InstancedMesh) mesh.dispose();
        else if (mesh.geometry instanceof InstancedBufferGeometry) mesh.geometry.dispose();
      },
    );
  };

  /** Pieces of one style at many spots, each starting after its own delay. */
  const scatter = (
    spots: Array<{ at: Vector3; delay: number }>,
    type: string | undefined,
    wait: number,
    scale = 1,
  ) => {
    if (!spots.length) return;
    const s = styleOf(type);
    const life = s.motion === 'ring' ? 420 : 460;
    const total = Math.max(...spots.map((p) => p.delay)) + life;
    const mesh = new InstancedMesh(
      s.shape,
      new MeshBasicMaterial({ transparent: true, opacity: 0.9, depthWrite: false }),
      spots.length * s.count,
    );
    const seeds = Array.from({ length: mesh.count }, (_, i) => {
      mesh.setColorAt(i, new Color(s.colors[i % s.colors.length]));
      return { a: Math.random() * Math.PI * 2, r: Math.random(), v: 0.6 + Math.random() * 0.6 };
    });
    show(mesh, wait, total, (t) => {
      for (let i = 0; i < mesh.count; i++) {
        const spot = spots[Math.floor(i / s.count)];
        const { a, r, v } = seeds[i];
        const nth = i % s.count;
        // Rings of one hit follow each other; everything else starts together.
        const lag = s.motion === 'ring' ? nth * 90 : r * 80;
        const k = (t * total - spot.delay - lag) / (life - 180);
        const on = k > 0 && k < 1;
        const out = 1 - (1 - k) * (1 - k);
        let size = s.size * scale * Math.sin(Math.PI * Math.min(1, k * 0.8 + 0.2));
        dummy.position.copy(spot.at);
        dummy.rotation.set(0, a, 0);
        if (s.motion === 'rise') {
          const spread = (0.16 + r * 0.32) * scale;
          dummy.position.x += Math.cos(a) * spread;
          dummy.position.z += Math.sin(a) * spread;
          dummy.position.y += k * v * 1.1 * scale;
        } else if (s.motion === 'ring') {
          dummy.position.y += s.shape === RING ? nth * 0.12 : 0;
          size = s.size * scale * (0.2 + out);
        } else {
          const far = (s.motion === 'burst' ? out : 1 - k * k) * v * 0.62 * scale;
          dummy.position.x += Math.cos(a) * far;
          dummy.position.z += Math.sin(a) * far;
          dummy.position.y +=
            s.motion === 'burst' ? (r * 1.3 * k - k * k) * scale : r * (1 - k) * 0.7;
          dummy.rotation.set(k * 5 * v, a, k * 4);
        }
        dummy.scale.setScalar(on ? Math.max(0, size) : 0);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (s.motion === 'ring') (mesh.material as MeshBasicMaterial).opacity = 0.9 * (1 - t * t);
    });
  };

  /** A crooked line of light that jumps about while it lasts. */
  const zap = (from: Vector3, to: Vector3, wait: number) => {
    const joints = Math.max(4, Math.round(from.distanceTo(to) * 1.6));
    const mesh = new InstancedMesh(
      RAY,
      new MeshBasicMaterial({ color: '#e8f4ff', transparent: true }),
      joints,
    );
    const up = new Vector3(0, 1, 0);
    let last = -1;
    show(mesh, wait, 240, (t) => {
      (mesh.material as MeshBasicMaterial).opacity = 1 - t * t;
      const jump = Math.floor(t * 5);
      if (jump === last) return;
      last = jump;
      let a = from.clone();
      for (let i = 0; i < joints; i++) {
        const b = from.clone().lerp(to, (i + 1) / joints);
        if (i < joints - 1)
          b.add(
            new Vector3(
              Math.random() - 0.5,
              Math.random() - 0.5,
              Math.random() - 0.5,
            ).multiplyScalar(0.5),
          );
        const along = b.clone().sub(a);
        dummy.position.copy(a).add(b).multiplyScalar(0.5);
        dummy.scale.set(0.035, along.length(), 0.035);
        dummy.quaternion.setFromUnitVectors(up, along.normalize());
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        a = b;
      }
      mesh.instanceMatrix.needsUpdate = true;
    });
  };

  /** A shaft of light from above. */
  const beam = (at: Vector3, color: string, wait: number) => {
    const mesh = new Mesh(
      RAY,
      new MeshBasicMaterial({ color, transparent: true, depthWrite: false }),
    );
    mesh.position.set(at.x, at.y + 1.2, at.z);
    show(mesh, wait, 420, (t) => {
      const wide = 0.34 * Math.sin(Math.PI * Math.sqrt(t));
      mesh.scale.set(wide, 3.2, wide);
      (mesh.material as MeshBasicMaterial).opacity = 0.55 * (1 - t);
    });
  };

  /**
   * A stream from `mouth` that spreads over `squares` for `ms`, and flares up on each as it gets
   * there. `mouth` is asked for when the stream starts, once whoever breathes is in position.
   */
  const breath = (
    mouth: () => Vector3,
    squares: Vector3[],
    type: string,
    wait: number,
    ms: number,
  ) => {
    const inks = BREATHS[type.toLowerCase()].map((c) => new Color(c));
    const stream = 150;
    const count = stream + squares.length;
    const puffs = new InstancedBufferGeometry();
    const card = new PlaneGeometry(1, 1);
    puffs.index = card.index;
    for (const name of ['position', 'uv']) puffs.setAttribute(name, card.getAttribute(name));
    puffs.instanceCount = count;
    const aim = new InstancedBufferAttribute(new Float32Array(count * 3), 3);
    const when = new InstancedBufferAttribute(new Float32Array(count * 4), 4);
    puffs.setAttribute('aim', aim).setAttribute('when', when);
    const material = new ShaderMaterial({
      uniforms: {
        sheet: { value: sheet },
        inks: { value: inks },
        now: { value: 0 },
        mouth: { value: new Vector3() },
      },
      vertexShader: PUFF_VERTEX,
      fragmentShader: PUFF_FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: CustomBlending,
      blendSrc: OneFactor,
      blendDst: OneMinusSrcAlphaFactor,
    });
    const from = new Vector3();
    let begun = false;
    const begin = () => {
      begun = true;
      from.copy(mouth());
      const reach = Math.max(...squares.map((s) => s.distanceTo(from)));
      const pour = ms * 0.5;
      for (let i = 0; i < stream; i++) {
        const to = squares[Math.floor(Math.random() * squares.length)];
        const far = to.distanceTo(from) / reach;
        aim.setXYZ(
          i,
          to.x + Math.random() - 0.5,
          to.y + 0.3 + Math.random() * 0.7,
          to.z + Math.random() - 0.5,
        );
        when.setXYZW(i, (i / stream) * pour, ms * 0.48, 1.5 + 1.7 * far, Math.random() * 6.28);
      }
      squares.forEach((s, k) => {
        const i = stream + k;
        aim.setXYZ(i, s.x, s.y + 0.6, s.z);
        const late = (s.distanceTo(from) / reach) * ms * 0.3 + Math.random() * 60;
        when.setXYZW(i, late, ms * 0.62, 2.6, -0.01 - Math.random() * 6.28);
      });
    };
    show(new Mesh(puffs, material), wait, ms, (t) => {
      if (!begun) begin();
      // The head is still moving while it pours, and the stream stays with it.
      if (t < 0.5) (material.uniforms.mouth.value as Vector3).copy(mouth());
      material.uniforms.now.value = t * ms;
    });
    const color = new Color(BREATHS[type.toLowerCase()][1]);
    track(wait, ms, (t) => {
      glow.color.copy(color);
      glow.position.copy(from).lerp(squares[squares.length >> 1], Math.min(1, t * 2));
      glow.position.y += 0.7;
      glow.intensity = 34 * Math.min(1, t * 6) * (1 - t) * (0.85 + 0.15 * Math.sin(t * 70));
    });
  };

  /** Something thrown: an arrow, or a ball of whatever it is trailing itself behind. */
  const missile = (from: Vector3, to: Vector3, type: string, wait: number, ms: number, arc = 0) => {
    const plain = isPhysical(type);
    const s = styleOf(type);
    const mesh = new InstancedMesh(
      plain ? RAY : DROP,
      new MeshBasicMaterial({ transparent: true, opacity: 0.95 }),
      plain ? 1 : 7,
    );
    for (let i = 0; i < mesh.count; i++)
      mesh.setColorAt(i, new Color(plain ? '#fff0b8' : s.colors[i % s.colors.length]));
    const side = new Vector3(from.z - to.z, 0, to.x - from.x).normalize();
    const along = to.clone().sub(from).normalize();
    show(mesh, wait, ms, (t) => {
      for (let i = 0; i < mesh.count; i++) {
        const k = Math.max(0, t - i * 0.045);
        dummy.position.lerpVectors(from, to, k).addScaledVector(side, Math.sin(Math.PI * k) * arc);
        dummy.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), along);
        if (plain) dummy.scale.set(0.035, 0.42, 0.035);
        else dummy.scale.setScalar(0.24 * (1 - i / 8));
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    });
  };

  return {
    flash,
    scatter,
    zap,
    beam,
    breath,
    missile,
    /** A single hit of `type` on whoever is at `at`. */
    hit(at: Vector3, type: string | undefined, wait: number, scale = 1) {
      scatter([{ at, delay: 0 }], type, wait, scale);
      if (type === 'radiant') beam(at, '#ffe9a0', wait);
      if (type === 'heal') beam(at, '#8df0b4', wait);
      if (!isPhysical(type)) flash(at, type, wait, 10 * scale);
    },
    /** Put the light out, for when everything is cut short. */
    dark() {
      glow.intensity = 0;
    },
    dispose: () => sheet.dispose(),
  };
}
