/**
 * A poster-style transition wipe: a flat colour panel sweeps in from one edge and back out the
 * other, covering the screen for a beat — used on screen changes, floor descents, and the run's
 * end. Mount a fresh instance (change its `key`) to replay it.
 *
 * Reduced-motion note: the CSS animation is disabled globally by the prefers-reduced-motion rule
 * in styles.css, which would otherwise leave this as a stuck solid-colour panel — so removal is
 * driven by a JS timer independent of the animation, giving a brief flash instead of a block.
 *
 * @module ui/art/Wipe
 */

import { useEffect, useState } from 'react';

export interface WipeProps {
  /** Any CSS colour, typically one of the house custom properties. */
  tone?: string;
  durationMs?: number;
}

export function Wipe({ tone = 'var(--oxblood)', durationMs = 520 }: WipeProps) {
  const [show, setShow] = useState(true);
  useEffect(() => {
    const t = window.setTimeout(() => setShow(false), durationMs + 80);
    return () => window.clearTimeout(t);
  }, [durationMs]);
  if (!show) return null;
  return (
    <div
      className="gt-wipe"
      style={{ background: tone, animationDuration: `${durationMs}ms` }}
      aria-hidden
    />
  );
}
