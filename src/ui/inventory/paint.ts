/**
 * The paint every model wears: pigment or metal, worn unevenly, with scales, fur or mail where a
 * material asks for them.
 *
 * @module ui/inventory/paint
 */

import { Color, DoubleSide, MeshStandardMaterial } from 'three';

export const STEEL = '#bfc6bd';
export const DARK_STEEL = '#8d958f';
export const BRASS = '#e0b23e';
export const GLOW = '#8fd8ff';

const METAL = new Set([STEEL, DARK_STEEL, BRASS, '#aeb6ad']);

/** Uneven colour and polish all over, so nothing looks moulded in plastic. */
function weather(shader: { vertexShader: string; fragmentShader: string }): void {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vRaw;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRaw = position;');
  shader.fragmentShader = shader.fragmentShader
    .replace(
      '#include <common>',
      `#include <common>
      varying vec3 vRaw;
      #ifdef SCALES
        uniform mat3 normalMatrix;
      #endif
      float speck(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
      float cloud(vec3 p) {
        vec3 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        vec2 o = vec2(0.0, 1.0);
        return mix(
          mix(mix(speck(i), speck(i + o.yxx), f.x), mix(speck(i + o.xyx), speck(i + o.yyx), f.x), f.y),
          mix(mix(speck(i + o.xxy), speck(i + o.yxy), f.x), mix(speck(i + o.xyy), speck(i + 1.0), f.x), f.y),
          f.z);
      }`,
    )
    .replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      float wear = 0.55 * cloud(vRaw * 9.0) + 0.3 * cloud(vRaw * 31.0) + 0.15 * cloud(vRaw * 90.0);
      diffuseColor.rgb *= 0.66 + 0.6 * wear;
      #ifdef USE_MAP // scenery comes in toy colours
        diffuseColor.rgb = mix(vec3(dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11))), diffuseColor.rgb, 0.5);
      #endif
      #ifdef MAIL
        // Laid on from whichever side the surface faces, so the rings never stretch.
        vec3 out1 = abs(cross(dFdx(vRaw), dFdy(vRaw)));
        vec2 row = out1.y > max(out1.x, out1.z) ? vRaw.xz : out1.x > out1.z ? vRaw.zy : vRaw.xy;
        row *= vec2(52.0, 66.0);
        row.x += 0.5 * mod(floor(row.y), 2.0);
        float link = smoothstep(0.22, 0.05, abs(length(fract(row) - 0.5) - 0.32));
        // Too small to see from across the table: settle on the average.
        link = mix(0.55, link, clamp(1.4 - 2.0 * fwidth(row.y), 0.0, 1.0));
        diffuseColor.rgb *= 0.3 + 0.85 * link;
      #endif
      #ifdef SCALES // how many to a unit: small domes, dark where they meet
        vec3 grid = vRaw * SCALES, lean = vec3(0.0);
        float near1 = 9.0, near2 = 9.0;
        for (int i = 0; i < 27; i++) {
          vec3 cell = floor(grid) + vec3(i % 3, (i / 3) % 3, i / 9) - 1.0;
          vec3 off = grid - cell - 0.5 - 0.7 * (vec3(speck(cell), speck(cell + 17.0), speck(cell + 43.0)) - 0.5);
          float far = dot(off, off);
          if (far < near1) { near2 = near1; near1 = far; lean = off; }
          else near2 = min(near2, far);
        }
        float fine = clamp(1.5 - 1.6 * length(fwidth(grid)), 0.0, 1.0);
        float dome = smoothstep(0.0, 0.32, sqrt(near2) - sqrt(near1));
        diffuseColor.rgb *= mix(1.0, 0.5 + 0.62 * dome, fine);
      #endif
      #ifdef STRIPES
        float band = sin(vRaw.z * 58.0 + vRaw.y * 22.0 + 5.0 * cloud(vRaw * 11.0));
        diffuseColor.rgb *= mix(1.0, 0.07, smoothstep(0.45, 0.7, band));
      #endif
      #ifdef FUR // strands, combed back and down
        vec3 comb = vec3(vRaw.x, 0.87 * vRaw.y - 0.5 * vRaw.z, 0.0) * 130.0;
        comb.z = (0.5 * vRaw.y + 0.87 * vRaw.z) * 13.0;
        float strand = 0.65 * cloud(comb) + 0.35 * cloud(comb * vec3(2.3, 2.3, 1.7));
        diffuseColor.rgb *= mix(1.0, 0.45 + 1.1 * strand, clamp(1.5 - 0.7 * length(fwidth(comb)), 0.0, 1.0));
      #endif`,
    )
    .replace(
      '#include <normal_fragment_maps>',
      `#include <normal_fragment_maps>
      #ifdef SCALES
        vec3 slope = normalMatrix * lean;
        normal = normalize(normal + 0.75 * fine * (slope - dot(slope, normal) * normal));
      #endif`,
    )
    .replace(
      '#include <roughnessmap_fragment>',
      `#include <roughnessmap_fragment>
      roughnessFactor = clamp(roughnessFactor + (wear - 0.5) * 0.5, 0.2, 1.0);`,
    );
}

/** A colour as paint shows it: pigment, not ink. */
export function pigment(color: string): Color {
  const c = new Color(color);
  const { h, s, l } = c.getHSL({ h: 0, s: 0, l: 0 });
  return c.setHSL(h, s * 0.72, l * 0.86);
}

/** `mail` looks like rings linked together rather than a sheet. */
export function paint(color: string, magic = false, mail = false): MeshStandardMaterial {
  const metal = METAL.has(color);
  const material = new MeshStandardMaterial({
    color,
    side: DoubleSide,
    metalness: metal ? 0.85 : 0,
    roughness: metal ? 0.42 : 0.84,
    ...(magic ? { emissive: new Color(GLOW), emissiveIntensity: 0.42 } : {}),
  });
  if (!metal) material.color.copy(pigment(color));
  if (mail) material.defines = { ...material.defines, MAIL: '' };
  material.onBeforeCompile = weather;
  return material;
}
