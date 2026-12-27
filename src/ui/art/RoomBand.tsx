/**
 * The room "establishing shot" — a wide flat-poster banner behind the room name, built from the
 * same {@link RoomGlyph} vocabulary rather than bespoke art per room kind: an oversized glyph
 * printed in the room's house colour. Keeps every room kind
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
  /** Half the height, for when the room below needs the space. */
  slim?: boolean;
}

export function RoomBand({ kind, title, subtitle, slim }: RoomBandProps) {
  const accent = roomAccent(kind);
  return (
    <div
      style={{
        position: 'relative',
        overflow: 'hidden',
        flexShrink: 0,
        borderRadius: 3,
        background: `color-mix(in oklab, ${accent} 26%, var(--pitch))`,
        padding: slim ? '0.3rem 1.1rem' : '0.9rem 1.1rem',
        minHeight: slim ? 44 : 84,
        display: 'flex',
        alignItems: 'center',
      }}
    >
      <SceneBackdrop name={roomSceneName(kind)} scrim="left" />
      <span
        aria-hidden
        style={{
          position: 'absolute',
          right: 12,
          top: '50%',
          transform: 'translateY(-50%)',
          color: accent,
        }}
      >
        <RoomGlyph kind={kind} size={slim ? 36 : 72} weight={1.8} />
      </span>
      <div style={{ position: 'relative', zIndex: 1, paddingRight: 84 }}>
        <h2 style={{ fontSize: slim ? '1.6rem' : 'clamp(1.9rem, 4vw, 2.7rem)', lineHeight: 0.95 }}>{title}</h2>
        {subtitle && <p style={{ margin: '0.25rem 0 0', color: 'var(--bone-dim)' }}>{subtitle}</p>}
      </div>
    </div>
  );
}
