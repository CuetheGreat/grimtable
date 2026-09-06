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

export type TerrainGlyphKind = 'wall' | 'difficult' | 'cover';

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
