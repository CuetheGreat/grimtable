/**
 * An optional illustrated backdrop that fills its positioned parent. Lazy-loads
 * `public/scenes/<name>.webp`; renders **nothing** until the image actually loads, so any surface
 * looks exactly as it does today until art is dropped in. Duotone-filtered to match the house
 * style, with a gradient scrim so overlaid text stays legible.
 *
 * The parent must be `position: relative` (or absolute/fixed) and usually `overflow: hidden`.
 *
 * @module ui/art/SceneBackdrop
 */

import { useState } from 'react';
import { sceneUrl, type SceneName } from './scenes';

export interface SceneBackdropProps {
  name: SceneName;
  /** Where the readable content sits, so the scrim darkens the opposite side. */
  scrim?: 'left' | 'center' | 'none';
  /** 0–1; how strongly the art shows through. Default 0.5. */
  opacity?: number;
}

const SCRIM: Record<'left' | 'center' | 'none', string> = {
  left: 'linear-gradient(90deg, var(--pitch) 0%, rgba(14,12,10,0.55) 38%, transparent 78%)',
  center: 'radial-gradient(120% 90% at 50% 50%, transparent 30%, var(--pitch) 100%)',
  none: 'transparent',
};

export function SceneBackdrop({ name, scrim = 'center', opacity = 0.5 }: SceneBackdropProps) {
  const url = sceneUrl(name);
  const [state, setState] = useState<'idle' | 'ok' | 'err'>('idle');
  const [seen, setSeen] = useState(url);
  if (url !== seen) {
    setSeen(url);
    setState('idle');
  }
  if (state === 'err') return null;

  return (
    <span
      aria-hidden
      style={{ position: 'absolute', inset: 0, zIndex: 0, overflow: 'hidden', pointerEvents: 'none' }}
    >
      <img
        src={url}
        alt=""
        loading="lazy"
        decoding="async"
        onLoad={() => setState('ok')}
        onError={() => setState('err')}
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          objectFit: 'cover',
          objectPosition: 'right center',
          filter: 'grayscale(0.7) contrast(1.05) sepia(0.35) hue-rotate(-8deg) brightness(0.85)',
          opacity: state === 'ok' ? opacity : 0,
          transition: 'opacity 0.4s ease',
        }}
      />
      {state === 'ok' && (
        <span style={{ position: 'absolute', inset: 0, background: SCRIM[scrim] }} />
      )}
    </span>
  );
}
