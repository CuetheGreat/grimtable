/**
 * Depth is colour. Every surface token in styles.css is mixed from one registered custom property,
 * `--depth-hue`; this module maps a floor to that hue and pins it on the document root (not on a
 * screen element, because the map overlay is portalled to `document.body`).
 *
 * @module ui/art/depth
 */

import { useEffect } from 'react';

const SURFACE_HUE = 150; // moss
const BOTTOM_HUE = 390; // ember, going the long way round: moss, teal, indigo, plum, ember

export function depthHue(floor: number, totalFloors: number): number {
  const t = totalFloors > 1 ? (floor - 1) / (totalFloors - 1) : 0;
  return Math.round(SURFACE_HUE + Math.max(0, Math.min(1, t)) * (BOTTOM_HUE - SURFACE_HUE));
}

/** Tint the whole UI to a floor while the calling screen is mounted. */
export function useDepthHue(floor: number, totalFloors: number): void {
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--depth-hue', String(depthHue(floor, totalFloors)));
    return () => void root.style.removeProperty('--depth-hue');
  }, [floor, totalFloors]);
}
