/** The player's board choices, kept between visits like the sound setting. @module ui/board3d/prefs */

export function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* not saved: the choice lasts until the fight ends */
  }
}

/** Animation is on unless the player, or their system's reduced-motion setting, says otherwise. */
export function savedLively(): boolean {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem('gt-lively');
  } catch {
    /* fall through to the system setting */
  }
  return saved ? saved === '1' : !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

export function savedBoard(): 'flat' | '3d' {
  try {
    return localStorage.getItem('gt-board') === 'flat' ? 'flat' : '3d';
  } catch {
    return '3d';
  }
}
