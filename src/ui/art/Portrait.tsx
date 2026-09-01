/**
 * A framed duotone portrait plate for SRD monster art. Resolves the stat-block `image` path to an
 * absolute URL, lazy-loads it, and falls back to `children` (usually a glyph) while loading or on
 * error — the network art is decoration, never load-bearing.
 *
 * @module ui/art/Portrait
 */

import { useState } from 'react';
import { monsterImageUrl } from './monsterImage';

export interface PortraitProps {
  /** Stat-block `image` path, a slug, or an absolute URL. */
  src: string | undefined | null;
  size: number;
  /** Extra flavour: tint the plate toward the oxblood wound (enemies). */
  wound?: boolean;
  radius?: number;
  style?: React.CSSProperties;
  /** Extra class names, e.g. `gt-portrait--torn` for a torn-photograph clip-path. */
  className?: string;
  /** Shown while loading or when the image is missing/broken. */
  children?: React.ReactNode;
}

export function Portrait({ src, size, wound, radius = 0, style, className, children }: PortraitProps) {
  const url = monsterImageUrl(src);
  const [state, setState] = useState<'idle' | 'ok' | 'err'>('idle');
  // Reset load state when the resolved URL changes (render-phase guard, not an effect).
  const [seenUrl, setSeenUrl] = useState(url);
  if (url !== seenUrl) {
    setSeenUrl(url);
    setState('idle');
  }

  return (
    <span
      className={`gt-portrait${wound ? ' gt-portrait--wound' : ''}${className ? ` ${className}` : ''}`}
      style={{ width: size, height: size, borderRadius: radius, ...style }}
    >
      {url && state !== 'err' && (
        <img
          src={url}
          alt=""
          loading="lazy"
          decoding="async"
          onLoad={() => setState('ok')}
          onError={() => setState('err')}
          style={{ opacity: state === 'ok' ? 1 : 0, transition: 'opacity 0.25s ease' }}
        />
      )}
      {state !== 'ok' && (
        <span
          style={{
            position: 'absolute',
            inset: 0,
            display: 'grid',
            placeItems: 'center',
            color: 'var(--ash)',
          }}
        >
          {children}
        </span>
      )}
    </span>
  );
}
