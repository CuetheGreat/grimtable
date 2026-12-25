/** One-ink icons for the body slots, drawn like the class sigils. */
import type { GearSlot } from '../../game/loot/equipment';

const PATHS: Record<GearSlot | 'pack', string> = {
  weapon: 'M25 5 12 18M9 15l8 8M12 20l-6 6M25 5l-1 6-9 9-3-3 9-9z',
  ranged: 'M9 5c12 3 15 10 14 22M9 5l14 22M6 26 24 8M24 8h-5M24 8v5',
  shield: 'M16 4c4 2 7 3 10 3 0 10-3 17-10 21C9 24 6 17 6 7c3 0 6-1 10-3zM16 10v11M11 14h10',
  armor: 'M11 5 5 9l2 7 3-1v12h12V15l3 1 2-7-6-4c-1 3-9 3-10 0z',
  cloak: 'M12 5h8l5 22c-5-2-6 1-9 0s-4 2-9 0zM12 5c1 3 7 3 8 0M16 9v14',
  gloves: 'M10 27V15l-3-4 2-2 4 4V6h3v7V5h3v8l1-6h3l-1 11v9zM10 22h12',
  boots: 'M11 4h8v14l7 4v5H11zM11 10h8M11 23h15',
  ring: 'M16 12a8 8 0 1 0 .1 0M12 5h8l2 3-6 5-6-5z',
  accessory: 'M7 4c0 9 4 12 9 12s9-3 9-12M16 16v3M16 19l5 5-5 5-5-5z',
  pack: 'M9 12c0-9 14-9 14 0v15H9zM12 8V5h8v3M9 18h14M14 18v4h4v-4',
};

export function GearGlyph({ slot, size = 24 }: { slot: GearSlot | 'pack'; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden
      style={{ flex: 'none', display: 'block' }}
    >
      <path d={PATHS[slot]} />
    </svg>
  );
}
