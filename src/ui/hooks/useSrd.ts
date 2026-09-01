/**
 * React hooks over the SRD data loader. `useSrdIndex` loads the manifest once for the whole app;
 * `useSrdRecord` fetches one record on demand.
 *
 * @module ui/hooks/useSrd
 */

import { useEffect, useState } from 'react';
import { loadSrdIndex, type SrdIndex } from '../../data/srdSource';

type LoadState<T> = { data: T | null; loading: boolean; error: string | null };

export function useSrdIndex(): LoadState<SrdIndex> {
  const [state, setState] = useState<LoadState<SrdIndex>>({
    data: null,
    loading: true,
    error: null,
  });

  useEffect(() => {
    let cancelled = false;
    loadSrdIndex()
      .then((data) => {
        if (cancelled) return;
        setState(
          data
            ? { data, loading: false, error: null }
            : { data: null, loading: false, error: 'Could not load the SRD data.' },
        );
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setState({ data: null, loading: false, error: String(e) });
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return state;
}
