/**
 * Room-kind glyphs — the same flat poster language as {@link Sigil}, used in the run masthead,
 * the room header, and the descent map legend.
 *
 * @module ui/art/RoomGlyph
 */

import { roomLabel } from '../../game/dungeon/types';
import type { RoomKind } from '../../game/dungeon/types';

const PATHS: Record<RoomKind, React.ReactNode> = {
  entrance: (
    <>
      <path d="M7 28V13a9 9 0 0 1 18 0v15" />
      <path d="M4 28h24M16 28v-9" />
    </>
  ),
  combat: (
    <>
      <path d="M7 5 22 22M8 3l3 1 1 3M25 5 10 22M24 27l-1-3-3-1" />
    </>
  ),
  elite: (
    <>
      <path d="M7 6 21 21M8 4l3 1 1 3M25 6 11 21M24 26l-1-3-3-1" />
      <circle cx="24" cy="9" r="3" fill="currentColor" stroke="none" />
    </>
  ),
  boss: (
    <>
      <path d="M16 3c-6 0-10 4-10 10 0 4 2 6 3 8v5h14v-5c1-2 3-4 3-8 0-6-4-10-10-10z" />
      <circle cx="12" cy="14" r="2" fill="currentColor" stroke="none" />
      <circle cx="20" cy="14" r="2" fill="currentColor" stroke="none" />
      <path d="M13 24v3M16 24v4M19 24v3" />
    </>
  ),
  rest: (
    <>
      <path d="M16 4c3 5-2 7 0 11 3-1 4-4 3-7 3 2 5 6 5 9a8 8 0 0 1-16 0c0-5 4-8 4-13z" />
    </>
  ),
  treasure: (
    <>
      <path d="M5 12h22v14H5z" />
      <path d="M5 12 9 5h14l4 7M16 12v14M11 17h10" />
    </>
  ),
  shop: (
    <>
      <circle cx="16" cy="16" r="12" />
      <path d="M16 8v16M20 11c-1-2-7-3-8 0s7 3 6 6-7 2-8 0" />
    </>
  ),
  event: (
    <>
      <circle cx="16" cy="16" r="12" />
      <path d="M12 12c0-3 8-3 8 1 0 3-4 3-4 6M16 23v.5" />
    </>
  ),
  puzzle: (
    <>
      <path d="M5 5h10v5a3 3 0 0 0 6 0V5h6v10h-5a3 3 0 0 0 0 6h5v6H17v-5a3 3 0 0 0-6 0v5H5V16h5a3 3 0 0 0 0-6H5z" />
    </>
  ),
  shrine: (
    <>
      <path d="M16 3 6 12v16h20V12z" />
      <path d="M16 12v10M11 17h10" />
    </>
  ),
  god: (
    <>
      <circle cx="16" cy="16" r="6" />
      <path d="M16 2v5M16 25v5M2 16h5M25 16h5M6 6l3.5 3.5M22.5 22.5 26 26M26 6l-3.5 3.5M9.5 22.5 6 26" />
    </>
  ),
  forge: (
    <>
      <path d="M4 16h13l5-4 6 1-1 4a6 6 0 0 1-6 4H8a4 4 0 0 1-4-4z" />
      <path d="M11 21v6h10v-6M20 5l7 8" />
    </>
  ),
  bloodAltar: (
    <>
      <path d="M8 24h16l-2 4H10zM10 24v-6a6 6 0 0 1 12 0v6" />
      <path d="M16 12V4M13 6l3-3 3 3" />
    </>
  ),
  quietRoom: (
    <>
      <path d="M7 6h13a5 5 0 0 1 5 5v15H12a5 5 0 0 1-5-5z" />
      <path d="M12 12h9M12 17h9" />
    </>
  ),
  stash: (
    <>
      <path d="M5 11h22v14a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3z" />
      <path d="M5 11 9 5h14l4 6M13 17h6" />
    </>
  ),
  reliquary: (
    <>
      <path d="M12 6h8l2 8-6 14-6-14z" />
      <path d="M10 14h12M16 6v22" />
    </>
  ),
  boundAlly: (
    <>
      <circle cx="16" cy="9" r="4" />
      <path d="M9 27c0-5 3-9 7-9s7 4 7 9M6 14l4 3M26 14l-4 3" />
    </>
  ),
  mercCamp: (
    <>
      <path d="M6 26 16 6l10 20zM16 6v20M11 20h10" />
    </>
  ),
  gauntlet: (
    <>
      <path d="M8 6h10v8a6 6 0 0 1-6 6H8zM18 10h4a4 4 0 0 1 0 8h-4M12 20v6" />
    </>
  ),
  trappedCorridor: (
    <>
      <path d="M5 11h22v14a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3z" />
      <path d="M5 11 9 5h14l4 6M12 18l4 4 4-4M16 22v-6" />
    </>
  ),
  arenaEchoes: (
    <>
      <circle cx="16" cy="16" r="11" />
      <path d="M16 6a10 10 0 0 1 0 20M11 12l-3 4 3 4" />
    </>
  ),
  collapsingCavern: (
    <>
      <path d="M4 22 10 8l5 8 4-6 8 12z" />
      <path d="M13 22l3-4 3 4" />
    </>
  ),
  cartographer: (
    <>
      <path d="M6 8l7-2 6 2 7-2v18l-7 2-6-2-7 2z" />
      <path d="M13 6v18M19 8v18" />
    </>
  ),
};

export interface RoomGlyphProps {
  kind: RoomKind;
  size?: number;
  weight?: number;
  style?: React.CSSProperties;
}

export function RoomGlyph({ kind, size = 22, weight = 1.9, style }: RoomGlyphProps) {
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
      aria-label={`${roomLabel(kind)} room`}
      style={{ flex: 'none', display: 'block', ...style }}
    >
      {PATHS[kind] ?? PATHS.combat}
    </svg>
  );
}

/** The house colour a given room kind reads in (matches the old `dotColor` intent). */
export function roomAccent(kind: RoomKind): string {
  switch (kind) {
    case 'boss':
    case 'elite':
    case 'bloodAltar':
      return 'var(--oxblood-lit)';
    case 'rest':
    case 'quietRoom':
      return 'var(--verd-lit)';
    case 'treasure':
    case 'shop':
    case 'god':
    case 'forge':
    case 'stash':
      return 'var(--brass-lit)';
    case 'shrine':
      return 'var(--verd-lit)';
    case 'event':
    case 'puzzle':
    case 'reliquary':
      return 'var(--violet-lit)';
    case 'boundAlly':
    case 'mercCamp':
      return 'var(--accent-blue)';
    case 'gauntlet':
    case 'arenaEchoes':
    case 'collapsingCavern':
      return 'var(--oxblood)';
    case 'trappedCorridor':
    case 'cartographer':
      return 'var(--brass-lit)';
    case 'entrance':
      return 'var(--bone-dim)';
    default:
      return 'var(--accent-blue)';
  }
}

/** A panel ground carrying a hint of the room's colour. */
export const roomTint = (accent: string) => `color-mix(in oklab, ${accent} 13%, var(--slab))`;
