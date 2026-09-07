/**
 * Battlefield-square glyphs — the same flat poster line-work as {@link RoomGlyph}, scaled down to
 * sit inside a combat grid cell. They mark what a square *is* so a player can read the board:
 *
 *   wall       — blocks movement and sight (not enterable)
 *   difficult  — enterable, but costs double movement
 *   cover      — enterable; a low obstacle that grants +2 AC to whoever stands behind it
 *
 * Drawn with `currentColor`; the caller sets the ink and the opacity.
 *
 * @module ui/art/TerrainGlyph
 */

import type { HazardKind } from '../../game/combat/hazards';

/** UI alias bound to the game-side hazard union so a new hazard kind forces a glyph + label. */
export type HazardGlyphKind = HazardKind;
export type TerrainGlyphKind = 'wall' | 'difficult' | 'cover' | HazardGlyphKind;

const PATHS: Record<TerrainGlyphKind, React.ReactNode> = {
  // Stacked brick courses — a solid, built barrier.
  wall: (
    <>
      <path d="M4 9h24M4 16h24M4 23h24" />
      <path d="M11 9v-3M21 9v-3M7 16V9M16 16V9M25 16V9M11 23v-7M21 23v-7M7 26v-3M25 26v-3" />
    </>
  ),
  // Scattered rubble / brambles — rough ground underfoot.
  difficult: (
    <>
      <path d="M6 22l4-6 4 5-3 4z" />
      <path d="M17 24l5-8 5 7-4 5z" />
      <path d="M9 8l3 3-3 3-3-3z" />
      <path d="M22 6l2 2-2 2-2-2z" />
    </>
  ),
  // A low barricade with slats — stand behind it for cover.
  cover: (
    <>
      <path d="M5 20h22v6H5z" />
      <path d="M10 20v6M16 20v6M22 20v6" />
      <path d="M8 20l3-6h10l3 6" />
    </>
  ),
  // Ember vent — a fissure venting flame.
  emberVent: (
    <>
      <path d="M16 5c4 5 6 8 6 12a6 6 0 01-12 0c0-3 2-5 3-8 1 3 3 4 3 6" />
      <path d="M8 24h16" />
    </>
  ),
  // Spike pit — a rimmed hole bristling with points.
  spikePit: (
    <>
      <path d="M5 12l3 8 3-8 3 8 3-8 3 8 3-8" />
      <path d="M4 22h24" />
      <path d="M8 26h16" />
    </>
  ),
  // Briar — tangled thorns.
  briar: (
    <>
      <path d="M6 24C10 16 12 20 16 12s6-4 10 12" />
      <path d="M11 17l-3-1 1 3M17 13l3-2-1 3M20 20l3 1-1-3" />
    </>
  ),
  // Noxious gas — rising billows.
  noxiousGas: (
    <>
      <path d="M7 22c-2 0-3-2-1-4 0-3 4-4 6-2 1-3 6-3 7 0 3-1 6 1 4 4" />
      <path d="M9 26c2 2 12 2 14 0" />
    </>
  ),
};

export interface TerrainGlyphProps {
  kind: TerrainGlyphKind;
  size?: number;
  weight?: number;
  style?: React.CSSProperties;
}

const LABELS: Record<TerrainGlyphKind, string> = {
  wall: 'Wall — blocks movement and sight',
  difficult: 'Difficult terrain — costs double movement',
  cover: 'Low cover — +2 AC to a creature behind it',
  emberVent: 'Ember vent — fire damage on entering or starting a turn here',
  spikePit: 'Spike pit — DEX save or fall prone and take damage',
  briar: 'Briar — difficult terrain that also cuts anything moving through',
  noxiousGas: 'Noxious gas — CON save or become poisoned until you leave',
};

export function TerrainGlyph({ kind, size = 18, weight = 1.7, style }: TerrainGlyphProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      stroke="currentColor"
      strokeWidth={weight}
      strokeLinejoin="round"
      strokeLinecap="round"
      role="img"
      aria-label={LABELS[kind]}
      style={{ flex: 'none', display: 'block', ...style }}
    >
      {PATHS[kind]}
    </svg>
  );
}

export const terrainLabel = (kind: TerrainGlyphKind): string => LABELS[kind];
