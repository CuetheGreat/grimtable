/**
 * The room "establishing shot" — a wide flat-poster banner behind the room name, built from the
 * same {@link RoomGlyph} vocabulary rather than bespoke art per room kind: an oversized glyph
 * watermark, a tinted gradient in the room's house colour, and a base rule. Keeps every room kind
 * visually distinct without a 10-illustration asset set to maintain.
 *
 * @module ui/art/RoomBand
 */

import type { RoomKind } from '../../game/dungeon/types';
import { RoomGlyph, roomAccent } from './RoomGlyph';
import { SceneBackdrop } from './SceneBackdrop';
import { roomSceneName } from './scenes';

export interface RoomBandProps {
  kind: RoomKind;
  title: string;
  subtitle?: string;
}

export function RoomBand({ kind, title, subtitle }: RoomBandProps) {
  const accent = roomAccent(kind);
  return (
    <div
      className="gt-ticked"
      style={{
        position: 'relative',
        overflow: 'hidden',
        flexShrink: 0,
        border: '1px solid var(--line)',
        borderBottom: `3px solid ${accent}`,
        background: `linear-gradient(115deg, color-mix(in srgb, ${accent} 16%, var(--pitch)) 0%, var(--pitch) 62%)`,
        padding: '1.1rem 1.2rem',
        minHeight: 76,
        display: 'flex',
        alignItems: 'center',
      }}
    >
      <SceneBackdrop name={roomSceneName(kind)} scrim="left" />
      <span
        aria-hidden
        style={{
          position: 'absolute',
          right: -18,
          top: '50%',
          transform: 'translateY(-50%)',
          color: accent,
          opacity: 0.16,
        }}
      >
        <RoomGlyph kind={kind} size={128} weight={1.4} />
      </span>
      <div style={{ position: 'relative', zIndex: 1 }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 10, color: accent }}>
          <RoomGlyph kind={kind} size={26} />
          <span
            style={{
              fontFamily: 'var(--font-display)',
              fontWeight: 600,
              textTransform: 'uppercase',
              letterSpacing: '0.14em',
              fontSize: '1.3rem',
              color: 'var(--bone)',
            }}
          >
            {title}
          </span>
        </span>
        {subtitle && (
          <p
            style={{
              margin: '0.25rem 0 0 2.3rem',
              fontFamily: 'var(--font-mono)',
              fontSize: '0.72rem',
              color: 'var(--bone-dim)',
              letterSpacing: '0.02em',
            }}
          >
            {subtitle}
          </p>
        )}
      </div>
    </div>
  );
}
