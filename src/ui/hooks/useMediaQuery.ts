/**
 * Subscribe to a CSS media query. SSR-safe (returns `false` until mounted). Used for the
 * small-viewport layout switches — see {@link useIsNarrow}.
 *
 * @module ui/hooks/useMediaQuery
 */

import { useEffect, useState } from 'react';

export function useMediaQuery(query: string): boolean {
  const get = () =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(query).matches
      : false;

  const [matches, setMatches] = useState(get);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia(query);
    const onChange = () => setMatches(mql.matches);
    onChange();
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, [query]);

  return matches;
}

/** Small laptop / tablet and down. Layouts collapse to a single column below this. */
export const useIsNarrow = () => useMediaQuery('(max-width: 720px)');
