/**
 * Class sigils — flat, two-tone poster glyphs in the house "midcentury gothic" style. One 32×32
 * viewBox each, drawn with `currentColor` so a caller sets the ink with `color`. Used on party
 * cards, the party-wizard tabs, and the landing hero.
 *
 * @module ui/art/Sigil
 */

type SigilName =
  | 'barbarian'
  | 'bard'
  | 'cleric'
  | 'druid'
  | 'fighter'
  | 'monk'
  | 'paladin'
  | 'ranger'
  | 'rogue'
  | 'sorcerer'
  | 'warlock'
  | 'wizard';

const PATHS: Record<SigilName, React.ReactNode> = {
  barbarian: (
    <>
      <path d="M16 3v26" />
      <path d="M16 6c4-3 9-2 11 1-3 3-8 4-11 2z" />
      <path d="M16 6C12 3 7 4 5 7c3 3 8 4 11 2z" />
    </>
  ),
  bard: (
    <>
      <circle cx="12" cy="21" r="7" />
      <path d="M17 16 26 5" />
      <path d="M24 3l4 1-1 4" />
    </>
  ),
  cleric: (
    <>
      <circle cx="16" cy="16" r="6" />
      <path d="M16 2v5M16 25v5M2 16h5M25 16h5M6 6l3.5 3.5M22.5 22.5 26 26M26 6l-3.5 3.5M9.5 22.5 6 26" />
    </>
  ),
  druid: (
    <>
      <path d="M16 29V14" />
      <path d="M16 15c-6 0-9-4-9-9 6 0 9 4 9 9z" />
      <path d="M16 18c5 0 8-3 8-8-5 0-8 3-8 8z" />
    </>
  ),
  fighter: (
    <>
      <path d="M6 5 24 25M8 3l3 1 1 3M23 3l-3 1-1 3" />
      <path d="M26 5 8 25M6 27l3-1 1-3M22 27l-3-1-1-3" />
    </>
  ),
  monk: (
    <>
      <path d="M16 4a12 12 0 1 0 8 3" />
      <circle cx="16" cy="16" r="3" fill="currentColor" stroke="none" />
    </>
  ),
  paladin: (
    <>
      <path d="M16 3 5 7v9c0 8 6 11 11 13 5-2 11-5 11-13V7z" />
      <path d="M16 10v11M11 14h10" />
    </>
  ),
  ranger: (
    <>
      <path d="M7 4a20 20 0 0 1 0 24" />
      <path d="M7 4c8 2 14 7 18 12M7 28c8-2 14-7 18-12" />
      <path d="M4 16h24M22 12l6 4-6 4" />
    </>
  ),
  rogue: (
    <>
      <path d="M16 3 20 20 16 24 12 20z" />
      <path d="M11 20h10M16 24v5" />
    </>
  ),
  sorcerer: (
    <>
      <path d="M16 2 18.5 12 28 8l-7 8 7 8-9.5-4L16 30l-2.5-10L4 24l7-8-7-8 9.5 4z" />
    </>
  ),
  warlock: (
    <>
      <path d="M16 4 28 16 16 28 4 16z" />
      <path d="M8 16c3-4 13-4 16 0-3 4-13 4-16 0z" />
      <circle cx="16" cy="16" r="2.4" fill="currentColor" stroke="none" />
    </>
  ),
  wizard: (
    <>
      <path d="M16 3 6 24h20z" />
      <path d="M3 27h26" />
      <path d="M16 9l1.6 3.4L21 13l-2.6 2.3.7 3.7L16 17l-3.1 2 .7-3.7L11 13l3.4-.6z" fill="currentColor" stroke="none" />
    </>
  ),
};

const ALIASES: Record<string, SigilName> = {
  warrior: 'fighter',
  mage: 'wizard',
  priest: 'cleric',
  thief: 'rogue',
};

export function sigilNameFor(className: string): SigilName | null {
  const k = className.trim().toLowerCase();
  if (k in PATHS) return k as SigilName;
  return ALIASES[k] ?? null;
}

export interface SigilProps {
  /** Class name, case-insensitive (e.g. "Fighter"). Unknown names render a neutral lozenge. */
  cls: string;
  size?: number;
  /** Stroke weight in viewBox units. */
  weight?: number;
  style?: React.CSSProperties;
  title?: string;
}

export function Sigil({ cls, size = 24, weight = 1.9, style, title }: SigilProps) {
  const name = sigilNameFor(cls);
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
      aria-label={title ?? `${cls} sigil`}
      style={{ flex: 'none', display: 'block', ...style }}
    >
      {name ? (
        PATHS[name]
      ) : (
        <rect x="9" y="9" width="14" height="14" transform="rotate(45 16 16)" />
      )}
    </svg>
  );
}
